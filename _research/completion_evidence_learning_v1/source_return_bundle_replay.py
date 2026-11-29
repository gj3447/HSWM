"""Run the fixed final-bundle comparison on two exposed, disjoint cohorts."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

from source_return_bundle_selector import select_from_document
from source_return_diagnosis import recovered, second_stage
from source_return_replay import (
    DEV_CASES, EXPOSED_QUALITY_PLAN, RECEIPT, archived_rows, object_json,
    pinned_json, read_analysis, require,
)


HERE = Path(__file__).resolve().parent
ARMS = ("lexical", "certificate_top3", "ungated", "selected")
ORIGINAL_RECEIPT = "e47971ccc94c86014840a003e52956319dc02901f460bfdeadb3bddedc9d1e21"


def strict_observation_indices(text, count):
    match = re.match(r"^\s*OBS\s*:\s*(.*?)(?=\b(?:CLAIM|GAP|OBS)\s*:|$)", text, re.I | re.S)
    if not match:
        return []
    indices = []
    for group in re.finditer(r"\[(\s*[0-9]+(?:\s*,\s*[0-9]+)*\s*)\]", match[1]):
        for token in group[1].split(","):
            i = int(token)
            if 0 <= i < count and i not in indices:
                indices.append(i)
    return indices


def stage_usage(root, row):
    usage = {}
    for phase, stage in zip(("analysis", "judge"), row["stages"], strict=True):
        trace = object_json(root, stage["result"]["execution"]["trace"]["traceContent"])
        response = object_json(root, trace["transport"]["response"])
        data = response.get("usage", {})
        numbers = [data.get(k) for k in ("prompt_tokens", "completion_tokens", "total_tokens")]
        require(all(type(x) is int and x >= 0 for x in numbers) and numbers[0] + numbers[1] == numbers[2],
                "Missing or inconsistent archived provider usage")
        usage[phase] = dict(zip(("input", "output", "total"), numbers))
    return usage


def replay_case(root, row, ref):
    question, doc_id, sentences, summary, source_sha, _ = read_analysis(root, row)
    # second_stage authenticates both wires, the prompt, the summary input, and ordered source revision.
    # Its legacy top-three return is deliberately not used to reconstruct the complete certificate.
    _, judge_sha = second_stage(root, row, question, source_sha, len(sentences))
    trace = object_json(root, row["stages"][1]["result"]["execution"]["trace"]["traceContent"])
    text = trace["uncertainty"].split(":", 1)[1].strip()
    cert = [] if text == "none" else [int(i.strip()) for i in text.split(",")]
    packet = {"sourceSha256": source_sha, "indices": cert}
    source = (root / "stores/frozen/objects" / source_sha).read_bytes()
    require(sha256(source).hexdigest() == source_sha, "Source object drift")
    anchors = strict_observation_indices(summary, len(sentences))
    result = select_from_document(source, question, {"sourceSha256": source_sha, "indices": anchors}, packet)
    lexical = result["lexical"]
    ungated = list(dict.fromkeys(cert + lexical))[:3] if 0 < len(cert) <= 3 else list(lexical)
    options = {"lexical": lexical, "certificate_top3": cert[:3], "ungated": ungated, "selected": result["selected"]}
    # The historical reference is joined only after retrieval has completed.
    require((ref["id"], ref["question"], ref["documentId"], ref["sentences"]) ==
            (row["caseId"], question, doc_id, sentences), "Reference/source binding failed")
    groups = ref["rationales"]
    relation = ref["expected"]["relation"]
    require(relation in {"SUPPORTED", "REFUTED", "INSUFFICIENT"} and bool(groups) == (relation != "INSUFFICIENT")
            and all(g and all(type(i) is int and 0 <= i < len(sentences) for i in g) for g in groups),
            "Invalid reference groups")
    return {
        **result, **options, "documentId": doc_id, "group": ref["group"], "claimId": ref["claimId"],
        "analysisTrace": row["analysis"]["traceSha256"], "judgeTrace": judge_sha,
        "relation": relation, "referenceGroups": groups, "certificate": cert, "strictAnchors": anchors,
        "complete": {m: recovered(ix, groups) for m, ix in options.items()},
        "selectedBytes": {m: sum(len(sentences[i].encode()) for i in ix) for m, ix in options.items()},
        "sourceBytes": len(source), "historicalUsage": stage_usage(root, row),
    }


def summarize(cases):
    positive = {uid: c for uid,c in cases.items() if c["referenceGroups"]}
    null = [c for c in cases.values() if not c["referenceGroups"]]
    arms = {}
    for method in ARMS:
        gains = [uid for uid,c in positive.items() if c["complete"][method] and not c["complete"]["lexical"]]
        losses = [uid for uid,c in positive.items() if c["complete"]["lexical"] and not c["complete"][method]]
        arms[method] = {
            "complete": sum(c["complete"][method] for c in positive.values()), "gainsVsLexical": gains,
            "lossesVsLexical": losses, "emptyOnNull": sum(not c[method] for c in null),
            "selectedBytes": sum(c["selectedBytes"][method] for c in cases.values()),
            "byRelation": {rel: [sum(c["complete"][method] for c in positive.values() if c["relation"] == rel),
                                 sum(c["relation"] == rel for c in positive.values())]
                           for rel in ("SUPPORTED", "REFUTED")},
        }
    return {
        "cases": len(cases), "eligible": len(positive), "null": len(null), "arms": arms,
        "dispositions": dict(Counter(c["reason"] for c in cases.values())),
        "acceptedOnNull": sum(c["accepted"] for c in null),
        "poolExclusionsVsUngated": [uid for uid,c in cases.items() if c["selected"] != c["ungated"]],
        "poolChangedCompletenessVsUngated": [uid for uid,c in positive.items() if c["complete"]["selected"] != c["complete"]["ungated"]],
        "historicalProviderCalls": 2 * len(cases), "newModelCalls": 0, "sourceBytes": sum(c["sourceBytes"] for c in cases.values()),
        "historicalTokens": {stage: {k: sum(c["historicalUsage"][stage][k] for c in cases.values())
                                    for k in ("input","output","total")} for stage in ("analysis","judge")},
        "passed": bool(arms["selected"]["gainsVsLexical"]) and not arms["selected"]["lossesVsLexical"],
    }


def replay(archive, quality):
    from source_return_quality_transfer import transfer_rows
    plan = pinned_json(quality / "plan.json", EXPOSED_QUALITY_PLAN)
    refs = {r["id"]:r for r in plan["cases"] if r["id"] in DEV_CASES}
    origin = pinned_json(HERE / "receipts" / (RECEIPT + ".json"), RECEIPT)
    arm = archive / "candidate"
    dev = {k: replay_case(arm, row, refs[k])
           for k,row in sorted(archived_rows(arm, origin["row_wire_inventories"]["candidate"]).items())}
    transfer = {k: replay_case(quality, row, ref) for k,row,ref in sorted(transfer_rows(quality), key=lambda x: x[0])}
    require(len(dev) == 12 and len(transfer) == 18 and not dev.keys() & transfer.keys(), "Cohort drift")
    for key in ("group", "claimId", "documentId", "sourceSha256"):
        require(not {c[key] for c in dev.values()} & {c[key] for c in transfer.values()}, f"Cohorts overlap: {key}")
    return {"development": dev, "transfer": transfer}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["summary", "cases", "case", "graph", "receipt"])
    parser.add_argument("--case-id", help="Case identifier for the case inspection mode")
    parser.add_argument("--archive", type=Path, default=Path(".hswm-local/semantic-repair-v2-20261115"))
    parser.add_argument("--quality", type=Path, default=Path(".hswm-local/judgment-quality-v2"))
    args = parser.parse_args()
    if (args.mode == "case") != bool(args.case_id):
        parser.error("case requires --case-id, which is only accepted in case mode")
    cohorts = replay(args.archive, args.quality)
    if args.mode == "case":
        found = [(scope, cases[args.case_id]) for scope, cases in cohorts.items() if args.case_id in cases]
        if len(found) != 1:
            parser.error("Case is outside the exposed cohorts")
        scope, case = found[0]
        print(json.dumps({"cohort": scope, "caseId": args.case_id, **case}, sort_keys=True, indent=2))
        return
    scores = {name: summarize(cases) for name,cases in cohorts.items()}
    result = {"cohorts": scores, "decision": "RETAIN_FOR_FRESH_EVALUATION" if all(
        s["passed"] for s in scores.values()) else "HOLD_DEFAULT", "newModelCalls": 0}
    if args.mode in ("graph", "receipt"):
        from source_return_bundle_graph import GRAPH_FIELDS, write_turtle
        projection = {scope: {uid: {key: case[key] for key in GRAPH_FIELDS} for uid,case in cases.items()}
                      for scope,cases in cohorts.items()}
        turtle = write_turtle(projection)
        if args.mode == "graph":
            print(turtle, end="")
            return
        pins = ("source_return_bundle_selector.py", "source_return_quality_transfer.py", "source_return_bundle_replay.py",
                "source_return_bundle_graph.py", "source_return_selection.py", "source_return_replay.py", "source_return_diagnosis.py",
                "source-return-bundle-shapes.ttl", "source-return-bundle-decisions.rq", "source-return-bundle-protocol-20261129.md")
        result = {"contract":"hswm-source-return-bundle-replay/v1", "scope":"EXPOSED_DEVELOPMENT_AND_HISTORICAL_TRANSFER",
                  "priorDiagnosisReceipt": ORIGINAL_RECEIPT, "qualityPlanSha256": EXPOSED_QUALITY_PLAN,
                  "tracePairPins": {name: sha256(json.dumps(
                      [[uid, c["analysisTrace"], c["judgeTrace"]] for uid,c in sorted(rows.items())],
                      separators=(",", ":")).encode()).hexdigest() for name,rows in cohorts.items()},
                  "graphSha256": sha256(turtle.encode()).hexdigest(),
                  "caseLogSha256": sha256(json.dumps(cohorts, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
                  "sourcePins": {f:sha256((HERE / f).read_bytes()).hexdigest() for f in pins}, "result":result}
    print(json.dumps(cohorts if args.mode == "cases" else result, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
