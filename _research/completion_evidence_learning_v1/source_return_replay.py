"""Replay the three preregistered sentence selectors on exposed historical executions."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re

from source_return_selection import select_indices


RECEIPT = "a37042dff16a227c9899709ed392809a3d8eba36175c3d79b39d81cb421f4e77"
EXPOSED_QUALITY_PLAN = "e72f1cada2ed5e903f24f57f11d2031cfc15c831cecfa72f6fa5a32eda88d052"
METHODS = ("summary_only", "summary_return", "source_only")
DEV_CASES = {
    "scifact-1166-9889151", "scifact-1224-21932050", "scifact-1246-7662395",
    "scifact-362-38587347", "scifact-437-18399038", "scifact-443-10165258",
    "scifact-475-18678095", "scifact-479-6325527", "scifact-598-25742130",
    "scifact-619-20888849", "scifact-628-24512064", "scifact-798-8551160",
}
BOUNDARIES = {"boundary-" + name for name in (
    "condition", "direction", "finite-exists", "private-cost", "private-result",
    "risk-utility", "same-policy", "unbounded",
)}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def pinned_json(path, expected):
    raw = path.read_bytes()
    require(digest(raw) == expected, f"Digest mismatch: {path.name}")
    return json.loads(raw)


def archived_rows(arm, pin):
    records, rows = [], {}
    expected = {
        "rows": {name + "-reasoned.json" for name in DEV_CASES | BOUNDARIES},
        "wire": {f"{i}-{suffix}" for i in range(1, 41) for suffix in
                 ("request.body", "request.json", "response.body", "response.json", "tokens.json")},
    }
    for directory in ("rows", "wire"):
        paths = sorted((arm / directory).iterdir())
        require({p.name for p in paths} == expected[directory], "Unexpected archive paths")
        for path in paths:
            raw = path.read_bytes()
            records.append({"path": f"{directory}/{path.name}", "bytes": len(raw), "sha256": digest(raw)})
            if directory == "rows" and re.fullmatch(r"scifact-\d+-\d+-reasoned\.json", path.name):
                row = json.loads(raw)
                require(row["split"] == "dev" and path.name == row["caseId"] + "-reasoned.json",
                        "Unexpected case or split in exposed row")
                rows[row["caseId"]] = row
    encoded = json.dumps(records, sort_keys=True, separators=(",", ":")).encode()
    require(len(records) == pin["files"] and digest(encoded) == pin["sha256"], "Arm inventory mismatch")
    require(len(rows) == 12, "Expected all twelve exposed SciFact development executions")
    return rows


def object_json(arm, descriptor):
    sha = descriptor["sha256"]
    require(re.fullmatch(r"[0-9a-f]{64}", sha) is not None, "Malformed content address")
    path = arm / "stores/frozen/objects" / sha
    require(path.stat().st_size == descriptor["byteLength"], "Native content length mismatch")
    return pinned_json(path, sha)


def read_analysis(arm, row):
    summary = row["analysis"]
    trace_ref = row["stages"][0]["result"]["execution"]["trace"]["traceContent"]
    require(row["stages"][0]["phase"] == "ANALYZE" and summary["traceSha256"] == trace_ref["sha256"],
            "Analysis summary does not refer to its native execution")
    trace = object_json(arm, trace_ref)
    request = object_json(arm, trace["requestContent"])
    sent = object_json(arm, trace["transport"]["request"])
    received = object_json(arm, trace["transport"]["response"])
    wire_id = row["wireIds"][0]
    for kind, obj in (("request", sent), ("response", received)):
        wire = arm / "wire" / f"{wire_id}-{kind}.body"
        require(json.loads(wire.read_bytes()) == obj, f"Archived {kind} differs from CAS trace")
    expected_message = json.loads(received["choices"][0]["message"]["content"])
    require(expected_message["uncertainty"] == summary["text"] == trace["uncertainty"]
            and expected_message["prediction"] == trace["prediction"] == "ANALYSIS_COMPLETE",
            "Summary differs from the recorded analysis response")
    require(request["executionId"] == trace["executionId"] and not trace["canonicalWrite"]
            and sent["messages"] == [{"role": "user", "content": request["prompt"]}],
            "Historical analysis request mismatch")
    payload = request["assembly"]["payload"]
    event = json.loads(payload["event"])
    require(event["phase"] == "ANALYZE", "Unexpected original event phase")
    frame, = payload["frames"]
    role, = [r for r in frame["roles"] if r["role"] == "evidence"]
    source = role["contentUtf8"]
    source_sha = digest(source.encode())
    require(source_sha == role["contentSha256"] and source in request["prompt"],
            "Original source is missing from the bound provider input")
    document = json.loads(source)
    parts = document["sentences"]
    require([s["index"] for s in parts] == list(range(len(parts))), "Noncanonical sentence order")
    return event["question"], document["documentId"], [s["text"] for s in parts], summary["text"], source_sha, len(source.encode())


def replay_arm(arm, pin, references):
    rows = {}
    for uid, row in archived_rows(arm, pin).items():
        question, doc_id, sentences, summary, sha, source_bytes = read_analysis(arm, row)
        selections = select_indices(question, summary, sentences)
        # Only the scorer below consumes the reference. The selector receives no label or rationale.
        ref = references[uid]
        require(ref["question"] == question and ref["documentId"] == doc_id and ref["sentences"] == sentences,
                "Reference belongs to another document or revision")
        gold = ref["rationales"]
        require(bool(gold) == (ref["expected"]["relation"] != "INSUFFICIENT")
                and all(group and all(0 <= i < len(sentences) for i in group) for group in gold),
                "Invalid reference rationale")
        choices = {}
        for method, indexes in selections.items():
            choices[method] = {
                "indices": indexes,
                "complete": any(set(group).issubset(indexes) for group in gold) if gold else None,
                "excerptBytes": sum(len(sentences[i].encode()) for i in indexes) if method != "summary_only" else 0,
            }
        rows[uid] = {"sourceSha256": sha, "traceSha256": row["analysis"]["traceSha256"],
                     "summaryBytes": len(summary.encode()), "sourceBytes": source_bytes,
                     "minimumReferenceSize": min(map(len, gold), default=None),
                     "hasReference": bool(gold), "choices": choices}
    return rows


def score(rows):
    positive = {k: v for k, v in rows.items() if v["hasReference"]}
    metrics = {}
    for method in METHODS:
        choices = [r["choices"][method] for r in rows.values()]
        metrics[method] = {
            "completeReferences": sum(r["choices"][method]["complete"] for r in positive.values()),
            "emptyWhenNoReference": sum(not r["choices"][method]["indices"] for r in rows.values()
                                        if not r["hasReference"]),
            "selectedIndices": sum(len(c["indices"]) for c in choices),
            "excerptBytes": sum(c["excerptBytes"] for c in choices),
            "summaryBytes": sum(r["summaryBytes"] for r in rows.values()) if method != "source_only" else 0,
        }
    paired = {"gains": [], "losses": [], "ties": []}
    for uid, row in sorted(positive.items()):
        left, right = (row["choices"][m]["complete"] for m in ("source_only", "summary_return"))
        paired["ties" if left == right else "gains" if right else "losses"].append(uid)
    return {"cases": len(rows), "withReference": len(positive), "withoutReference": len(rows)-len(positive),
            "metrics": metrics, "paired": paired}


def diagnose(rows):
    """Post-hoc localization after the frozen three-sentence comparison."""
    changed_sets, changed_order, missed = [], [], {}
    for uid, row in sorted(rows.items()):
        source, returned = (row["choices"][m] for m in ("source_only", "summary_return"))
        if set(source["indices"]) != set(returned["indices"]):
            changed_sets.append(uid)
        elif source["indices"] != returned["indices"]:
            changed_order.append(uid)
        if returned["complete"] is False:
            missed[uid] = row["minimumReferenceSize"]
    return {"differentMembership": changed_sets, "orderOnly": changed_order,
            "missedWithShortestReferenceLength": missed,
            "fullEvidenceJsonBytesAllCases": sum(row["sourceBytes"] for row in rows.values())}


def audit(archive, quality_plan):
    receipt = pinned_json(Path(__file__).parent / "receipts" / (RECEIPT + ".json"), RECEIPT)
    references = {c["id"]: c for c in pinned_json(quality_plan, EXPOSED_QUALITY_PLAN)["cases"]}
    arms = {arm: replay_arm(archive / arm, receipt["row_wire_inventories"][arm], references)
            for arm in ("candidate", "baseline")}
    require(arms["candidate"].keys() == arms["baseline"].keys(), "Unequal cohorts")
    for uid, primary in arms["candidate"].items():
        other = arms["baseline"][uid]
        require(primary["sourceSha256"] == other["sourceSha256"]
                and primary["choices"]["source_only"] == other["choices"]["source_only"], "Raw control drift")
    primary = score(arms["candidate"])
    net = len(primary["paired"]["gains"]) - len(primary["paired"]["losses"])
    return {"scope": "EXPOSED_DEVELOPMENT_RETRIEVAL_REPLAY", "archiveReceipt": RECEIPT,
            "primary": primary, "sensitivity": score(arms["baseline"]),
            "decision": "RETAIN_FOR_INDEPENDENT_TEST" if net >= 1 else "HOLD_CURRENT_SELECTOR",
            "postHoc": diagnose(arms["candidate"]), "rows": arms, "newModelCalls": 0}


def make_receipt(result):
    here = Path(__file__).parent
    encoded = json.dumps(result, sort_keys=True, separators=(",", ":")).encode()
    return {
        "schema": "hswm-source-return-replay-observation/1",
        "authority": "agent(codex):OFFLINE_DEVELOPMENT_MEASUREMENT",
        "scope": result["scope"], "priorReceipt": RECEIPT, "qualityPlanSha256": EXPOSED_QUALITY_PLAN,
        "resultSha256": digest(encoded), "decision": result["decision"], "newModelCalls": 0,
        "primary": result["primary"], "sensitivity": result["sensitivity"], "postHoc": result["postHoc"],
        "inputs": {name: digest((here / name).read_bytes()) for name in (
            "source-return-protocol-20261128.md", "source_return_selection.py", "source_return_replay.py",
        )},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Frozen semantic-repair-v2 development archive")
    parser.add_argument("quality_plan", type=Path, help="Pinned, previously evaluated November 8 plan")
    parser.add_argument("--receipt", action="store_true", help="Emit the reproducible aggregate evidence record")
    args = parser.parse_args()
    result = audit(args.archive, args.quality_plan)
    print(json.dumps(make_receipt(result) if args.receipt else result, sort_keys=True, indent=2))
