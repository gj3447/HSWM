"""Inspect the selection mechanism on previously exposed, source-pinned executions."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

from source_return_replay import (
    DEV_CASES, EXPOSED_QUALITY_PLAN, RECEIPT, archived_rows, object_json,
    pinned_json, read_analysis, require,
)
from source_return_selection import select_indices
from source_return_rank_trace import rank_trace
from source_return_challenger import select_challenger


HERE = Path(__file__).resolve().parent
ARMS = ("source_only", "summary_return", "challenger", "challenger_no_obs", "archived_second_stage",
        "posthoc_neighbor3")


def recovered(indices, groups):
    return any(set(g).issubset(indices) for g in groups) if groups else None


def package_indices(values, size, limit):
    require(len(values) <= limit and len(set(values)) == len(values) and
            all(type(i) is int and 0 <= i < size for i in values), "Invalid selector output")
    return list(values)


def second_stage(arm, row, question, source_sha, num_sentences):
    _, judge = row["stages"]
    require(judge["phase"] == "CLASSIFY", "Missing second stage")
    pointer = judge["result"]["execution"]["trace"]["traceContent"]
    trace = object_json(arm, pointer)
    request = object_json(arm, trace["requestContent"])
    transmitted = object_json(arm, trace["transport"]["request"])
    received = object_json(arm, trace["transport"]["response"])
    for side, obj in (("request", transmitted), ("response", received)):
        raw = arm / "wire" / f"{row['wireIds'][1]}-{side}.body"
        require(json.loads(raw.read_bytes()) == obj, "Second stage wire/CAS mismatch")
    payload = request["assembly"]["payload"]
    frame, = payload["frames"]
    evidence, = [r for r in frame["roles"] if r["role"] == "evidence"]
    event = json.loads(payload["event"])
    require(request["executionId"] == trace["executionId"] and not trace["canonicalWrite"]
            and transmitted["messages"] == [{"role": "user", "content": request["prompt"]}]
            and event["phase"] == "JUDGE" and event["question"] == question
            and event["analysis"] == row["analysis"] and evidence["contentSha256"] == source_sha
            and sha256(evidence["contentUtf8"].encode()).hexdigest() == source_sha
            and evidence["contentUtf8"] in request["prompt"], "Second stage input binding failed")
    answer = json.loads(received["choices"][0]["message"]["content"])
    certificate = answer["uncertainty"]
    require(certificate == trace["uncertainty"] and answer["prediction"] == trace["prediction"],
            "Second stage response mismatch")
    match = re.fullmatch(r"EVIDENCE:\s*(none|\d+(?:\s*,\s*\d+)*)\s*", certificate)
    require(match is not None, "Unsupported historical certificate")
    values = [] if match[1] == "none" else [int(x) for x in match[1].split(",")]
    return package_indices(values, num_sentences, 5)[:3], pointer["sha256"]


def observation_indices(summary, size):
    """Legacy diagnostic only. A parenthesized quantity can look like a pointer."""
    obs = re.match(r"\s*OBS\s*:\s*(.*?)(?=;?\s*(?:CLAIM|GAP)\s*:|$)", summary, re.I | re.S)
    anchors = []
    if obs:
        for match in re.finditer(r"\[(\d+(?:\s*,\s*\d+)*)\]|\((\d+)\)", obs[1]):
            anchors.extend(int(x) for x in (match[1] or match[2]).split(","))
    return list(dict.fromkeys(i for i in anchors if 0 <= i < size))


def source_window(source_sha, size, source_only, pointer):
    """Build candidates from explicitly indexed, version-bound evidence. Fail back to lexical retrieval."""
    package_indices(source_only, size, 3)
    if not re.fullmatch(r"[0-9a-f]{64}", source_sha):
        raise ValueError("Malformed current source digest")
    if not isinstance(pointer, dict) or pointer.get("sourceSha256") != source_sha:
        return {"status": "SOURCE_VERSION_MISMATCH", "anchors": [], "pool": sorted(source_only),
                "selected": list(source_only)}
    ids = pointer.get("indices")
    if not isinstance(ids, list) or not all(type(i) is int and 0 <= i < size for i in ids):
        return {"status": "INVALID_SENTENCE_POINTER", "anchors": [], "pool": sorted(source_only),
                "selected": list(source_only)}
    anchors = list(dict.fromkeys(ids))
    pool = sorted(set(source_only).union(j for i in anchors for j in (i-1, i, i+1) if 0 <= j < size))
    ordered = list(anchors)
    for i in anchors:
        ordered.extend(j for j in (i-1, i+1) if 0 <= j < size)
    neighbor_first = list(dict.fromkeys(ordered + source_only))[:3]
    return {"status": "SOURCE_VERSION_MATCH", "anchors": anchors, "pool": pool, "selected": neighbor_first}


def challenger_ids(result):
    return [s["sentence_index"] for s in result["selected"]]


def choices(question, summary, sentences):
    baseline = rank_trace(question, summary, sentences, limit=3)
    require(baseline["selections"] == select_indices(question, summary, sentences, 3), "Rank trace drift")
    candidate = select_challenger(question, summary, sentences, limit=3)
    removed = select_challenger(question, "", sentences, limit=3)
    options = {m: baseline["selections"][m] for m in ("source_only", "summary_return")}
    options.update(challenger=challenger_ids(candidate), challenger_no_obs=challenger_ids(removed))
    return baseline, candidate, options


def diagnose_case(question, summary, sentences, groups, ranks, options, window):
    by_index = {r["index"]: r for r in ranks}
    require(len(by_index) == len(sentences) and sorted(r["rank"] for r in ranks) == list(range(1,len(sentences)+1)),
            "Trace does not rank the complete document")
    rank_of = {i: r["rank"] for i,r in by_index.items()}
    strict_anchors = select_indices(question, summary, sentences, 3)["summary_only"]
    originals = set(options["source_only"]) | set(options["summary_return"])
    obs, pool = window["anchors"], window["pool"]
    matched = sorted(rank_of, key=rank_of.get)[:len(pool)]
    feasible = [g for g in groups if len(g) <= 3]
    pool_bytes = {name: sum(len(sentences[i].encode()) for i in indices) for name, indices in
                  (("sourceTop3", options["source_only"]), ("adjacentPool", pool), ("matchedDepth", matched))}
    reference = sorted({i for group in groups for i in group})
    per_term = {}
    tokens = re.findall(r"[a-z0-9]+", question.lower())
    if groups and not recovered(options["summary_return"], groups):
        for term in sorted(set(tokens)):
            shorter = " ".join(t for t in tokens if t != term)
            shifted = rank_trace(shorter, summary, sentences, limit=3)
            changes = {r["index"]: r["rank"] for r in shifted["sentences"] if r["index"] in reference}
            per_term[term] = {"ranks": changes, "complete": recovered(shifted["selections"]["summary_return"], groups)}

    oracle = None
    if groups:
        smallest = min(groups, key=lambda g: (len(g), g))
        injected = "[" + ", ".join(str(i) for i in smallest) + "]"
        oracle = recovered(select_indices(question, injected, sentences, 3)["summary_return"], groups)
    return {
        "referenceRanks": [[rank_of[i] for i in group] for group in groups],
        "minimumRawDepth": min((max(rank_of[i] for i in group) for group in groups), default=None),
        "missingByReferenceGroup": [[i for i in group if i not in options["summary_return"]] for group in groups],
        "strictAnchorIndices": strict_anchors, "expandedOBSAnchors": obs, "expandedPool": pool,
        "windowPointerStatus": window["status"], "windowPointerOrigin": "LEGACY_OBS_HEURISTIC",
        "poolTextBytes": pool_bytes,
        "unionOracleAt3": any(set(g) <= originals for g in feasible) if groups else None,
        "expandedPoolOracleAt3": any(set(g) <= set(pool) for g in feasible) if groups else None,
        "matchedDepthPool": matched,
        "matchedDepthOracleAt3": any(set(g) <= set(matched) for g in feasible) if groups else None,
        "injectedGoldAnchorComplete": oracle, "singleTermRemoval": per_term,
    }


def misses(cases):
    """Small local view of the exact missing reference sentences and their blockers."""
    result = {}
    for uid, case in cases.items():
        if case["complete"]["summary_return"] is not False:
            continue
        diag = case["diagnosis"]
        rows = case["baselineTrace"]["sentences"]
        required = {i for group in case["referenceGroups"] for i in group}
        key_fields = ("index", "rank", "score", "matched_query_terms", "anchor_position", "reason")
        result[uid] = {
            "referenceGroups": case["referenceGroups"], "missing": diag["missingByReferenceGroup"],
            "strictAnchors": diag["strictAnchorIndices"], "expandedObsAnchors": diag["expandedOBSAnchors"],
            "rawDepthRequired": diag["minimumRawDepth"], "selections": case["selections"],
            "referenceAndTop3": [{k: row[k] for k in key_fields} for row in rows
                                 if row["rank"] <= 3 or row["index"] in required],
            "successfulSingleTermRemovals": [t for t, item in diag["singleTermRemoval"].items() if item["complete"]],
            "injectedGoldAnchorComplete": diag["injectedGoldAnchorComplete"],
        }
    return result


def replay(archive, quality_plan, case_id=None, include_text=False):
    receipt = pinned_json(HERE / "receipts" / (RECEIPT + ".json"), RECEIPT)
    arm = archive / "candidate"
    rows = archived_rows(arm, receipt["row_wire_inventories"]["candidate"])
    refs = {r["id"]:r for r in pinned_json(quality_plan, EXPOSED_QUALITY_PLAN)["cases"] if r["id"] in DEV_CASES}
    case_ids = [case_id] if case_id else sorted(DEV_CASES)
    cases = {}
    for uid in case_ids:
        row = rows[uid]
        question, doc, sentences, summary, source_sha, _ = read_analysis(arm, row)
        base, candidate, options = choices(question, summary, sentences)
        pointer = {"sourceSha256": source_sha, "indices": observation_indices(summary, len(sentences))}
        window = source_window(source_sha, len(sentences), options["source_only"], pointer)
        options["posthoc_neighbor3"] = window["selected"]
        options["archived_second_stage"], judge_sha = second_stage(arm, row, question, source_sha, len(sentences))
        for indices in options.values():
            package_indices(indices, len(sentences), 3)
        # References first join the evaluation after all ordinary selections have been made.
        ref = refs[uid]
        require((question,doc,sentences) == (ref["question"],ref["documentId"],ref["sentences"]),
                "Historical reference has a different question or document")
        groups = ref["rationales"]
        require(all(g and len(set(g)) == len(g) and all(0 <= i < len(sentences) for i in g) for g in groups),
                "Invalid reference groups")
        case = {
            "sourceSha256": source_sha, "analysisTrace": row["analysis"]["traceSha256"], "judgeTrace": judge_sha,
            "documentId": doc, "referenceGroups": groups, "selections": options,
            "complete": {m: recovered(indices, groups) for m,indices in options.items()},
            "diagnosis": diagnose_case(question, summary, sentences, groups, base["sentences"], options, window),
            "baselineTrace": base, "challengerTrace": candidate,
        }
        if include_text:
            case["localText"] = {"question": question, "summary": summary, "sentences": sentences}
        cases[uid] = case
    return cases


def aggregate(cases):
    eligible = {uid:c for uid,c in cases.items() if c["referenceGroups"]}
    insufficient = [c for c in cases.values() if not c["referenceGroups"]]
    scores = {
        m: {
            "complete": sum(c["complete"][m] for c in eligible.values()),
            "emptyNoReference": sum(not c["selections"][m] for c in insufficient),
        } for m in ARMS
    }
    pairs = {}
    base = "source_only"
    for alt in ARMS[1:]:
        pairs[alt] = {
            "gains": [uid for uid,c in eligible.items() if c["complete"][alt] and not c["complete"][base]],
            "losses": [uid for uid,c in eligible.items() if c["complete"][base] and not c["complete"][alt]],
        }
    route = pairs["challenger"]
    return {
        "cohort": len(cases), "eligible": len(eligible), "withoutReference":len(insufficient),
        "scores": scores, "pairedVsSource": pairs,
        "unionOracleAt3": sum(c["diagnosis"]["unionOracleAt3"] for c in eligible.values()),
        "expandedPoolOracleAt3": sum(c["diagnosis"]["expandedPoolOracleAt3"] for c in eligible.values()),
        "matchedDepthOracleAt3": sum(c["diagnosis"]["matchedDepthOracleAt3"] for c in eligible.values()),
        "expandedPoolSizes": [len(c["diagnosis"]["expandedPool"]) for c in cases.values()],
        "poolTextBytes": {k: sum(c["diagnosis"]["poolTextBytes"][k] for c in cases.values())
                          for k in ("sourceTop3", "adjacentPool", "matchedDepth")},
        "decision": "RETAIN_FOR_INDEPENDENT_TEST" if route["gains"] and not route["losses"] else "HOLD_CHALLENGER",
        "newModelCalls": 0,
    }


def receipt(summary, turtle):
    files = (
        "source_return_selection.py", "source_return_replay.py", "source_return_rank_trace.py",
        "source_return_challenger.py", "source_return_diagnosis.py", "source_return_diagnosis_graph.py",
        "source-return-adversarial-protocol-20261129.md", "source-return-diagnosis-shapes.ttl",
        "source-return-misses.rq",
    )
    return {
        "contract": "hswm-source-return-adversarial-replay/v1",
        "scope": "PREVIOUSLY_EXPOSED_DEVELOPMENT_AND_POSTHOC_DIAGNOSIS",
        "archiveReceiptSha256": RECEIPT, "exposedQualityPlanSha256": EXPOSED_QUALITY_PLAN,
        "reader": "source-return-adversarial-20261129.md and hswm-learning-efficacy",
        "sourcePins": {f: sha256((HERE / f).read_bytes()).hexdigest() for f in files},
        "graphSha256": sha256(turtle.encode()).hexdigest(), "result": summary,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["summary", "case", "misses", "graph", "receipt"])
    parser.add_argument("--archive", type=Path, default=Path(".hswm-local/semantic-repair-v2-20261115"))
    parser.add_argument("--quality-plan", type=Path, default=Path(".hswm-local/judgment-quality-v2/plan.json"))
    parser.add_argument("--case-id", choices=sorted(DEV_CASES))
    parser.add_argument("--include-text", action="store_true", help="Include source text only in local case output")
    args = parser.parse_args()
    if (args.mode == "case") != bool(args.case_id) or (args.include_text and args.mode != "case"):
        parser.error("case requires --case-id. --include-text is only available for case.")
    cases = replay(args.archive, args.quality_plan, args.case_id, args.include_text)
    if args.mode in ("graph", "receipt"):
        from source_return_diagnosis_graph import write_turtle
        summary = aggregate(cases)
        turtle = write_turtle(cases, summary)
        if args.mode == "graph":
            print(turtle, end="")
        else:
            print(json.dumps(receipt(summary, turtle), sort_keys=True, indent=2))
    elif args.mode == "misses":
        print(json.dumps(misses(cases), sort_keys=True, indent=2))
    else:
        print(json.dumps(cases[args.case_id] if args.case_id else aggregate(cases), sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
