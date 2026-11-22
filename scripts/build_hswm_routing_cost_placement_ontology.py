#!/usr/bin/env python3
"""Project a source-bound OMC placement observation for the routing-cost suffix.

The report names observed capabilities and the separate conjunctive admission
requirements.  A listed capability never becomes an eligible execution path
until every requirement in that same observation is MET.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "_research/completion_evidence_learning_v1/routing-cost-placement-20261122.json"
OUT = ROOT / "ontology/development/HSWM_ROUTING_COST_PLACEMENT_2026-11-22.v1.json"


def digest(value: bytes | str) -> str:
    return hashlib.sha256(value.encode() if isinstance(value, str) else value).hexdigest()


def canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fail(message: str) -> None:
    raise ValueError(message)


def source_spec(value: object, label: str) -> dict[str, str]:
    if not isinstance(value, dict):
        fail(f"{label}: source object required")
    path, sha = value.get("source_path"), value.get("source_sha256")
    if not isinstance(path, str) or not path or not isinstance(sha, str) or len(sha) != 64:
        fail(f"{label}: source_path/source_sha256 required")
    return {"source_path": path, "source_sha256": sha}


def uid(role: str, identity: object) -> str:
    return f"sym:Concept:hswm-routing-placement-{role}-{digest(canonical(identity))}"


def edge(source: str, target: str, kind: str, scope: str) -> dict[str, str]:
    return {"from_uid": source, "to_uid": target, "type": kind, "scope": scope,
            "authority_class": "SECONDARY_AI", "status": "DOCUMENTED"}


def build(report: dict[str, object], report_path: str, report_sha: str) -> dict[str, object]:
    if report.get("contract") != "hswm-routing-cost-placement/v1":
        fail("unsupported placement report")
    status = report.get("placement_status")
    observed_at = report.get("observed_at")
    if status not in {"ELIGIBLE", "NOT_ELIGIBLE", "BLOCKED"} or not isinstance(observed_at, str):
        fail("placement status/observed_at invalid")
    continuation = report.get("continuation")
    observations = report.get("observations")
    candidates = report.get("candidates")
    requirements = report.get("requirements")
    decision = report.get("decision")
    if not isinstance(continuation, dict) or not isinstance(observations, list) or not isinstance(candidates, list) or not isinstance(requirements, list) or not isinstance(decision, dict):
        fail("continuation/observations/candidates/requirements/decision required")
    root_uid = "sym:AbstractNode:hswm-routing-cost-placement-20261122"
    place_uid = uid("decision", {"observed_at": observed_at, "status": status, "continuation": continuation})
    nodes: list[dict[str, object]] = []
    relations: list[dict[str, str]] = []
    root_props = {"name": "HSWM 비용 측정 OMC 배치 판정", "description": "후속 실행 후보와 현재 admission 조건을 분리한 source-bound projection.",
                  "standard_graph_role": "RCP_ROOT", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                  "source_path": report_path, "source_sha256": report_sha,
                  "claim_boundary": "PLACEMENT_OBSERVATION_NOT_EXECUTION_OR_EFFECT",
                  "projection_nonclaim": "NOT_CANON_NOT_ADMISSION_PERMISSION_NOT_RESOURCE_POOLING"}
    nodes.append({"uid": root_uid, "labels": ["AbstractNode"], "properties": root_props})
    place_props = {"name": str(continuation.get("original_run_id", "routing-cost continuation")),
                   "description": str(decision.get("reason", "Current placement decision.")),
                   "standard_graph_role": "RCP_PLACEMENT", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                   "placement_status": status, "observed_at": observed_at, "source_path": report_path, "source_sha256": report_sha,
                   "claim_boundary": "CURRENT_OBSERVATION_ONLY"}
    for key, value in continuation.items():
        if isinstance(value, (str, bool, int, float)):
            place_props[f"continuation_{key}"] = value
    nodes.append({"uid": place_uid, "labels": ["Concept"], "properties": place_props})
    relations.append(edge(root_uid, place_uid, "HAS_CONCEPT", "PLACEMENT_DECISION"))
    measurement_anchor = "sym:AbstractNode:hswm-routing-cost-measurement-20261121"
    relations.append(edge(place_uid, measurement_anchor, "REFERENCES", "MEASUREMENT_CONTEXT"))
    sources: dict[tuple[str, str], str] = {}
    def add_source(source: dict[str, str], purpose: str) -> str:
        key = (source["source_path"], source["source_sha256"])
        if key in sources:
            return sources[key]
        source_uid = uid("source", key)
        nodes.append({"uid": source_uid, "labels": ["Concept"], "properties": {
            "name": key[0], "description": purpose, "standard_graph_role": "RCP_SOURCE", "authority_class": "SECONDARY_AI",
            "record_lifecycle": "ACTIVE", **source, "source_binding_role": "PLACEMENT_EVIDENCE"}})
        sources[key] = source_uid
        return source_uid
    report_source = {"source_path": report_path, "source_sha256": report_sha}
    relations.append(edge(place_uid, add_source(report_source, "Placement report."), "REFERENCES", "PLACEMENT_REPORT"))
    candidate_ids: set[str] = set()
    candidate_uids: dict[str, str] = {}
    for item in candidates:
        if not isinstance(item, dict):
            fail("candidate must be object")
        ident, candidate_status, role = item.get("id"), item.get("status"), item.get("role")
        if not all(isinstance(v, str) and v for v in (ident, candidate_status, role)) or ident in candidate_ids:
            fail("invalid candidate identity")
        if candidate_status not in {"ELIGIBLE", "NOT_ELIGIBLE", "UNKNOWN"}:
            fail("candidate status invalid")
        candidate_ids.add(ident)
        candidate_uid = uid("candidate", {"placement": place_uid, "id": ident})
        candidate_uids[ident] = candidate_uid
        props = {"name": ident, "description": str(item.get("reason", role)), "standard_graph_role": "RCP_CANDIDATE",
                 "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE", "candidate_id": ident,
                 "candidate_status": candidate_status, "candidate_role": role,
                 "source_path": report_path, "source_sha256": report_sha}
        nodes.append({"uid": candidate_uid, "labels": ["Concept"], "properties": props})
        relations.append(edge(place_uid, candidate_uid, "HAS_CONCEPT", "PLACEMENT_CANDIDATE"))
    observation_ids: set[str] = set()
    for item in observations:
        if not isinstance(item, dict):
            fail("observation must be object")
        ident, kind, item_status = item.get("id"), item.get("kind"), item.get("status")
        if not all(isinstance(v, str) and v for v in (ident, kind, item_status)) or ident in observation_ids:
            fail("invalid observation identity")
        if kind not in {"CLIENT", "GPU_SERVER", "STORAGE", "ADMISSION", "SCOPE"} or item_status not in {"MEASURED", "UNAVAILABLE", "BLOCKED", "STALE"}:
            fail("observation kind/status invalid")
        observation_ids.add(ident)
        source = source_spec(item, f"observation {ident}")
        props = {"name": ident, "description": str(item.get("subject_id", kind)), "standard_graph_role": "RCP_OBSERVATION",
                 "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE", "observation_id": ident,
                 "observation_kind": kind, "observation_status": item_status, "observed_at": str(item.get("observed_at", observed_at)),
                 **source}
        details = item.get("details", {})
        if not isinstance(details, dict):
            fail("observation details must be object")
        for key, value in details.items():
            if isinstance(value, (str, bool, int, float)):
                props[f"detail_{key}"] = value
            elif isinstance(value, (list, dict)):
                props[f"detail_{key}"] = canonical(value)
        item_uid = uid("observation", {"placement": place_uid, "id": ident})
        nodes.append({"uid": item_uid, "labels": ["Concept"], "properties": props})
        relations.append(edge(place_uid, item_uid, "HAS_CONCEPT", "PLACEMENT_OBSERVATION"))
        relations.append(edge(item_uid, add_source(source, "Placement observation evidence."), "HAS_SOURCE", "OBSERVATION_SOURCE"))
    observed = {item["id"] for item in observations}
    requirement_ids: set[str] = set()
    unmet = []
    for item in requirements:
        if not isinstance(item, dict):
            fail("requirement must be object")
        ident, kind, state, candidate = item.get("id"), item.get("kind"), item.get("status"), item.get("candidate_id")
        refs = item.get("observation_ids")
        if not all(isinstance(v, str) and v for v in (ident, kind, state)) or ident in requirement_ids:
            fail("invalid requirement identity")
        if kind not in {"CPU", "RAM", "STORAGE", "MODEL", "SCOPE"} or state not in {"MET", "UNMET", "UNKNOWN"}:
            fail("requirement kind/status invalid")
        if not isinstance(candidate, str) or candidate not in candidate_uids:
            fail("requirement candidate missing")
        if not isinstance(refs, list) or not refs or not all(isinstance(v, str) and v in observed for v in refs):
            fail("requirement observations missing")
        reason = item.get("reason")
        if not isinstance(reason, str) or not reason:
            fail("requirement reason required")
        requirement_ids.add(ident)
        req_uid = uid("requirement", {"placement": place_uid, "id": ident})
        props = {"name": ident, "description": reason, "standard_graph_role": "RCP_REQUIREMENT", "authority_class": "SECONDARY_AI",
                 "record_lifecycle": "ACTIVE", "requirement_id": ident, "requirement_kind": kind,
                 "requirement_status": state, "candidate_id": candidate, "source_path": report_path, "source_sha256": report_sha}
        nodes.append({"uid": req_uid, "labels": ["Concept"], "properties": props})
        relations.append(edge(candidate_uids[candidate], req_uid, "HAS_CONCEPT", "CANDIDATE_REQUIREMENT"))
        relations.append(edge(req_uid, add_source(report_source, "Conjunctive placement requirement report."), "HAS_SOURCE", "REQUIREMENT_SOURCE"))
        for reference in refs:
            ob_uid = uid("observation", {"placement": place_uid, "id": reference})
            relations.append(edge(req_uid, ob_uid, "REFERENCES", "REQUIREMENT_EVIDENCE"))
        if state != "MET":
            unmet.append(ident)
    declared = decision.get("eligible_placement_ids")
    candidates = decision.get("candidate_placement_ids")
    if not isinstance(declared, list) or not isinstance(candidates, list) or not all(isinstance(x, str) for x in declared + candidates):
        fail("candidate/eligible declarations invalid")
    by_candidate = {ident: [] for ident in candidate_ids}
    for item in requirements:
        by_candidate[item["candidate_id"]].append(item["status"])
    required_kinds = {"CPU", "RAM", "STORAGE", "MODEL", "SCOPE"}
    for ident, states in by_candidate.items():
        kinds = {item["kind"] for item in requirements if item["candidate_id"] == ident}
        if len(states) != 5 or kinds != required_kinds:
            fail(f"candidate {ident} must declare each requirement kind exactly once")
    actual_eligible = {ident for ident, states in by_candidate.items() if all(state == "MET" for state in states)}
    if status == "ELIGIBLE" and not declared:
        fail("eligible placement has no eligible candidate")
    if status != "ELIGIBLE" and declared:
        fail("noneligible placement cannot declare eligible candidates")
    if set(candidates) != candidate_ids or len(candidates) != len(candidate_ids):
        fail("decision must name every candidate exactly once")
    for item in report["candidates"]:
        if (item["status"] == "ELIGIBLE") != (item["id"] in actual_eligible):
            fail("candidate status differs from its requirements")
    if set(declared) != actual_eligible:
        fail("eligible candidates must equal candidates with every MET requirement")
    run_intent = report.get("run_intent")
    if run_intent is not None:
        if not isinstance(run_intent, dict):
            fail("run intent must be object")
        source = source_spec(run_intent, "run intent")
        receipt_path = (ROOT / source["source_path"]).resolve()
        receipt_path.relative_to(ROOT)
        raw = receipt_path.read_bytes()
        if digest(raw) != source["source_sha256"]:
            fail("run receipt has changed since this placement report")
        receipt = json.loads(raw)
        if receipt.get("contract") != "hswm-routing-cost-omc-attempt/v1" or receipt.get("original_run_id") != continuation.get("original_run_id"):
            fail("run intent has a different original experiment")
        ident, intent_status = receipt["run_id"], receipt["omc_status"]
        if intent_status not in {"WAITING", "START_INTENT", "SUCCEEDED", "FAILED", "UNKNOWN"}:
            fail("unknown OMC status")
        intent_uid = uid("run-intent", {"placement": place_uid, "id": ident})
        props = {"name": ident, "description": "OMC run readback for the remaining experiment.",
                 "standard_graph_role": "RCP_RUN_INTENT", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                 "intent_id": ident, "intent_status": intent_status, "observed_at": receipt["observed_at"],
                 "original_responses": receipt["historical_calls"], "remaining_calls": receipt["maximum_new_calls"],
                 "maximum_new_tokens": receipt["maximum_new_tokens"], "count_basis": receipt["new_calls_basis"], **source}
        count = receipt["observed_new_calls"]
        if count is not None:
            if type(count) is not int or not 0 <= count <= receipt["maximum_new_calls"]:
                fail("invalid observed completion count")
            props["observed_new_calls"] = count
        if "completed_wait" in receipt:
            props["wait_returned_status"] = receipt["completed_wait"]["returned_status"]
            props["wait_limit_seconds"] = receipt["completed_wait"]["configured_wait_seconds"]
        nodes.append({"uid": intent_uid, "labels": ["Concept"], "properties": props})
        relations.append(edge(place_uid, intent_uid, "HAS_CONCEPT", "PLACEMENT_RUN_INTENT"))
        relations.append(edge(intent_uid, add_source(source, "OMC run intent and readback."), "HAS_SOURCE", "RUN_INTENT_SOURCE"))
    for node in nodes:
        props = node["properties"]
        props.setdefault("claim_boundary", "SCOPED_PLACEMENT_OBSERVATION_ONLY")
        props.setdefault("projection_nonclaim", "NOT_ADMISSION_PERMISSION_NOT_EXECUTION_NOT_EFFECT")
    return {"schema_version": "hswm-routing-cost-placement/v1", "bundle_uid": root_uid,
            "status": "PLACEMENT_PROJECTION", "nonclaim": "NOT_RESOURCE_POOLING_NOT_ADMISSION_PERMISSION_NOT_EXECUTION",
            "authority_boundary": "Candidate capabilities and live admission are distinct. Eligibility requires every declared requirement to be MET.",
            "artifact_bindings": [], "expected_counts": {"nodes": len(nodes), "relations": len(relations), "anchors": 1},
            "anchors": [{"uid": measurement_anchor, "name": "routing-cost measurement run", "required_labels": ["AbstractNode"]}],
            "nodes": nodes, "relations": relations}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args()
    report_path = args.report.resolve()
    try:
        relative = report_path.relative_to(ROOT)
    except ValueError as error:
        raise ValueError("report outside HSWM") from error
    bundle = build(json.loads(report_path.read_text()), str(relative), digest(report_path.read_bytes()))
    bound = {str(relative): digest(report_path.read_bytes()), str(Path(__file__).resolve().relative_to(ROOT)): digest(Path(__file__).read_bytes())}
    for node in bundle["nodes"]:
        props = node["properties"]
        path, sha = props.get("source_path"), props.get("source_sha256")
        if isinstance(path, str) and isinstance(sha, str):
            bound[path] = sha
    for path, sha in sorted(bound.items()):
        candidate = (ROOT / path).resolve()
        if not candidate.is_file() or candidate.relative_to(ROOT) is None or digest(candidate.read_bytes()) != sha:
            raise ValueError(f"source binding invalid: {path}")
        bundle["artifact_bindings"].append({"path": path, "sha256": sha})
    args.output.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"bundle": str(args.output.relative_to(ROOT)), **bundle["expected_counts"]}))


if __name__ == "__main__":
    main()
