"""Replay the fixed semantic repairs on the archived development and transfer cohorts."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

from source_return_bundle_replay import ORIGINAL_RECEIPT, stage_usage
from source_return_diagnosis import recovered, second_stage
from source_return_quality_transfer import transfer_rows
from source_return_replay import (
    DEV_CASES, EXPOSED_QUALITY_PLAN, RECEIPT, archived_rows, object_json, pinned_json, read_analysis, require,
)
from source_semantic_repair import repair_decision


HERE = Path(__file__).resolve().parent
BUNDLE_RECEIPT = "4b632b6b7741afeddd9ad5c3cd7b90c6dc4038716c90f58b2493840a33b37ce8"
GRAPH_FIELDS = ("sourceSha256", "judgeTrace", "analysisTrace", "historicalVerdict", "refutationStatus",
                "refutationReason", "retrievalStatus", "baseline", "selected", "comparisonIndices",
                "certificate", "referenceGroups", "relation")


def measure_case(arm, row, reference):
    question, doc_id, sentences, summary, source_sha, _ = read_analysis(arm, row)
    _, judge_sha = second_stage(arm, row, question, source_sha, len(sentences))
    judge = object_json(arm, row["stages"][1]["result"]["execution"]["trace"]["traceContent"])
    encoded = judge["uncertainty"].split(":",1)[1].strip()
    indices = [] if encoded == "none" else [int(i.strip()) for i in encoded.split(",")]
    history = {
        "sourceSha256": source_sha, "questionSha256": sha256(question.encode()).hexdigest(),
        "analysis": summary, "indices": indices,
        "verdict": {"S": "SUPPORTED", "R": "REFUTED", "U": "INSUFFICIENT"}[judge["prediction"]],
    }
    raw = (arm / "stores/frozen/objects" / source_sha).read_bytes()
    result = repair_decision(raw, question, history)
    require((row["caseId"], question, doc_id, sentences) ==
            (reference["id"], reference["question"], reference["documentId"], reference["sentences"]),
            "Scorer reference has a different source, ID or question")
    groups = reference["rationales"]
    relation = reference["expected"]["relation"]
    require(bool(groups) == (relation != "INSUFFICIENT"), "Invalid reference")
    return {
        **result, "analysisTrace": row["analysis"]["traceSha256"], "judgeTrace": judge_sha,
        "referenceGroups": groups, "relation": relation, "group":reference["group"],
        "claimId": reference["claimId"], "documentId": doc_id,
        "baselineComplete": recovered(result["baseline"], groups),
        "selectedComplete": recovered(result["selected"], groups),
        "textBytes": {k:sum(len(sentences[i].encode()) for i in result[k]) for k in ("baseline","selected")},
        "historicalTokens": stage_usage(arm, row),
    }


def replay(archive, quality):
    refs = {r["id"]:r for r in pinned_json(quality / "plan.json", EXPOSED_QUALITY_PLAN)["cases"] if r["id"] in DEV_CASES}
    archived = pinned_json(HERE / "receipts" / (RECEIPT + ".json"), RECEIPT)
    arm = archive / "candidate"
    dev = {uid: measure_case(arm, row, refs[uid]) for uid,row in sorted(
        archived_rows(arm,archived["row_wire_inventories"]["candidate"]).items())}
    transfer = {uid: measure_case(quality, row, ref) for uid,row,ref in transfer_rows(quality)}
    require(len(dev)==12 and len(transfer)==18 and not dev.keys() & transfer.keys(), "Cohort drift")
    for field in ("group","claimId","documentId","sourceSha256"):
        require(not {c[field] for c in dev.values()} & {c[field] for c in transfer.values()}, f"Overlap: {field}")
    return {"development":dev, "transfer":transfer}


def summarize(cases):
    positives = {k:v for k,v in cases.items() if v["referenceGroups"]}
    nulls = {k:v for k,v in cases.items() if not v["referenceGroups"]}
    previous_r = {k:v for k,v in cases.items() if v["historicalVerdict"] == "REFUTED"}
    issued = {k:v for k,v in previous_r.items() if v["refutationStatus"] == "REFUTED"}
    held = {k:v for k,v in previous_r.items() if v["refutationStatus"] != "REFUTED"}
    return {
        "n": len(cases), "grounded":len(positives), "noReference":len(nulls),
        "baselineComplete":sum(c["baselineComplete"] for c in positives.values()),
        "selectedComplete":sum(c["selectedComplete"] for c in positives.values()),
        "gains":[k for k,c in positives.items() if c["selectedComplete"] and not c["baselineComplete"]],
        "losses":[k for k,c in positives.items() if c["baselineComplete"] and not c["selectedComplete"]],
        "changedLists":[k for k,c in cases.items() if c["baseline"] != c["selected"]],
        "comparisonsOnNull":[k for k,c in nulls.items() if c["comparisonIndices"]],
        "retrievalStatuses":dict(Counter(c["retrievalStatus"] for c in cases.values())),
        "pastRefutations":len(previous_r), "pastTrueRefutations":sum(c["relation"]=="REFUTED" for c in previous_r.values()),
        "issuedRefutations":len(issued), "issuedTrue":sum(c["relation"]=="REFUTED" for c in issued.values()),
        "issuedFalse":[k for k,c in issued.items() if c["relation"]!="REFUTED"],
        "withheldTrue":[k for k,c in held.items() if c["relation"]=="REFUTED"],
        "withheldFalse":[k for k,c in held.items() if c["relation"]!="REFUTED"],
        "refutationDispositions":dict(Counter(c["refutationStatus"] for c in previous_r.values())),
        "priorityReviewForMissingComponent":[k for k,c in held.items()
                                            if c["refutationQueue"]=="REVIEW_CLAIM_COMPONENT_ABSENT_AS_WRITTEN"],
        "selectedBytes":{k:sum(c["textBytes"][k] for c in cases.values()) for k in ("baseline","selected")},
        "historicalTokens": {phase:sum(c["historicalTokens"][phase]["total"] for c in cases.values())
                             for phase in ("analysis","judge")},
    }


def evaluate(cohorts):
    scores = {scope:summarize(cases) for scope,cases in cohorts.items()}
    baseline = pinned_json(HERE / "receipts" / (BUNDLE_RECEIPT + ".json"), BUNDLE_RECEIPT)["result"]["cohorts"]
    for scope,v in scores.items():
        original = baseline[scope]
        require((v["n"],v["baselineComplete"],v["selectedBytes"]["baseline"]) ==
                (original["cases"],original["arms"]["selected"]["complete"],original["arms"]["selected"]["selectedBytes"]),
                "Previous bundle comparator failed to reproduce")
    return {"cohorts":scores, "newModelCalls":0, "trainWrites":0,
            "scope":"EXPOSED_HISTORICAL_DEVELOPMENT_AND_TRANSFER"}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode",choices=("summary","cases","case","graph","receipt"))
    parser.add_argument("--archive", type=Path, default=Path(".hswm-local/semantic-repair-v2-20261115"))
    parser.add_argument("--quality", type=Path, default=Path(".hswm-local/judgment-quality-v2"))
    parser.add_argument("--case-id")
    args=parser.parse_args()
    if (args.mode=="case") != bool(args.case_id):
        parser.error("case requires --case-id; other modes take the full cohort")
    cohorts = replay(args.archive,args.quality)
    result = evaluate(cohorts)
    if args.mode=="case":
        selected = [c[args.case_id] for c in cohorts.values() if args.case_id in c]
        if len(selected)!=1: parser.error("Case outside the exposed cohorts")
        result = selected[0]
    elif args.mode=="cases":
        result = cohorts
    elif args.mode in ("graph","receipt"):
        from source_semantic_repair_graph import write_turtle
        public = {scope:{uid: graph_case(c) for uid,c in cases.items()} for scope,cases in cohorts.items()}
        graph=write_turtle(public)
        if args.mode=="graph":
            print(graph,end="")
            return
        pins = ("source-semantic-repair-protocol-20261129.md","source_semantic_repair.py","source_semantic_repair_replay.py",
                "comparison_evidence_repair.py","refutation_evidence_repair.py","source_semantic_repair_graph.py",
                "source-semantic-repair-shapes.ttl","source-semantic-repair-decisions.rq")
        result = {"schema":"hswm-comparison-refutation-replay/v1","priorBundleReceipt":BUNDLE_RECEIPT,
                  "priorDiagnosisReceipt":ORIGINAL_RECEIPT, "qualityPlanSha256":EXPOSED_QUALITY_PLAN,
                  "sourcePins":{f:sha256((HERE/f).read_bytes()).hexdigest() for f in pins},
                  "graphSha256":sha256(graph.encode()).hexdigest(),
                  "caseLogSha256":sha256(json.dumps(cohorts,sort_keys=True,separators=(",",":")).encode()).hexdigest(),
                  "observation":result}
    print(json.dumps(result,ensure_ascii=False,indent=2,sort_keys=True))


def graph_case(case):
    record = {k:case[k] for k in GRAPH_FIELDS}
    proof = case["refutationAudit"]
    record["checkedQuotes"] = [{"index":i, "sha256":h} for i,h in zip(
        proof.get("checked_indices", []), proof.get("checked_quote_sha256", []), strict=True)]
    found = case["comparison"].get("comparisons", [])
    if found:
        observation, = found
        record["comparisonRecord"] = {
            "index": observation["sentence_index"], "endpoint": observation["endpoint"],
            "unit": observation["unit"], "denominator": observation["rate_denominator"],
            "population": observation["rate_population"] or "UNSPECIFIED",
            "kind": "OBS_MEASURE_FAMILY_PROXY" if observation["proxy"] else "DIRECT_ENDPOINT_COMPARISON",
            "groups": [{k:entry[k] for k in ("group","value")} for entry in observation["measurements"]],
        }
    return record


if __name__ == "__main__":
    main()
