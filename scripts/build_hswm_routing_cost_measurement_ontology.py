#!/usr/bin/env python3
"""Build a source-bound graph view of one routing-cost measurement report.

The report is deliberately small and shareable.  Raw model wires, private
artifact roots, and credentials remain outside this projection.  A metric is
either measured with a scalar value and source digest, or unavailable with a
reason.  Zero remains a valid measured scalar and is never used as a stand-in
for an unavailable observation.
"""
from __future__ import annotations

import hashlib
import json
import sys
import argparse
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "_research/completion_evidence_learning_v1/routing-cost-measurement-20261121.json"
OUT = ROOT / "ontology/development/HSWM_ROUTING_COST_MEASUREMENT_2026-11-21.v1.json"


def digest(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode()
    return hashlib.sha256(data).hexdigest()


def canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fail(message: str) -> None:
    raise ValueError(message)


def source_spec(value: object, label: str) -> dict[str, str]:
    if not isinstance(value, dict):
        fail(f"{label}: source must be an object")
    path, sha = value.get("source_path"), value.get("source_sha256")
    if not isinstance(path, str) or not path or not isinstance(sha, str) or len(sha) != 64:
        fail(f"{label}: source path and SHA-256 are required")
    return {"source_path": path, "source_sha256": sha}


def numeric(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def stable_uid(role: str, identity: object) -> str:
    return f"sym:Concept:hswm-routing-cost-{role}-{digest(canonical(identity))}"


def relation(from_uid: str, to_uid: str, type_: str, scope: str) -> dict[str, str]:
    return {"from_uid": from_uid, "to_uid": to_uid, "type": type_, "scope": scope,
            "authority_class": "SECONDARY_AI", "status": "DOCUMENTED"}


def build(report: dict[str, object], report_path: str, report_sha: str) -> dict[str, object]:
    if report.get("contract") != "hswm-routing-cost-measurement/v1":
        fail("unsupported report contract")
    run_id = report.get("run_id")
    status = report.get("status")
    observed_at = report.get("observed_at")
    if not all(isinstance(item, str) and item for item in (run_id, status, observed_at)):
        fail("run_id, status, observed_at are required strings")
    if status not in {"MEASURED", "BLOCKED", "PARTIAL"}:
        fail("unsupported run status")
    protocol = source_spec(report.get("protocol"), "protocol")
    conditions = report.get("conditions")
    cohort = report.get("cohort")
    metrics = report.get("metrics")
    if not isinstance(conditions, dict) or not isinstance(cohort, dict) or not isinstance(metrics, list) or not metrics:
        fail("conditions, cohort, and nonempty metrics are required")
    panels = cohort.get("panels")
    if not isinstance(panels, dict) or panels.get("primary") != 24 or panels.get("trigger") != 6:
        fail("expected fixed 24 primary and 6 trigger panel declaration")
    if not isinstance(cohort.get("source_lock_sha256"), str) or not isinstance(cohort.get("selection_sha256"), str):
        fail("cohort source and selection digests are required")

    root_uid = "sym:AbstractNode:hswm-routing-cost-measurement-20261121"
    run_uid = stable_uid("run", run_id)
    nodes: list[dict[str, object]] = []
    relations: list[dict[str, str]] = []

    root_props = {"name": "HSWM 판단 경로 비용 측정", "description": "실제/차단된 routing-cost 실행과 지표 출처를 분리한 source-bound projection.",
                  "standard_graph_role": "RCM_ROOT", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                  "claim_boundary": "MEASUREMENT_SCOPE_ONLY_NOT_W_LEARNING_NOT_POPULATION_EFFECT",
                  "projection_nonclaim": "NOT_CANON_NOT_LIVE_RUNTIME_STATE_NOT_BILLING_OR_ENERGY_PROOF", "source_path": report_path,
                  "source_sha256": report_sha}
    nodes.append({"uid": root_uid, "labels": ["AbstractNode"], "properties": root_props})

    run_props = {"name": str(run_id), "description": "One logical measurement study; managed segments and their failure/success states are reported separately.",
                 "standard_graph_role": "RCM_RUN", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                 "run_status": status, "observed_at": observed_at, "source_path": report_path, "source_sha256": report_sha,
                 "cohort_source_lock_sha256": cohort["source_lock_sha256"], "cohort_selection_sha256": cohort["selection_sha256"],
                 "primary_cases": 24, "trigger_cases": 6, "claim_boundary": "DECLARED_RUN_SCOPE_ONLY"}
    nodes.append({"uid": run_uid, "labels": ["Concept"], "properties": run_props})
    relations.append(relation(root_uid, run_uid, "HAS_CONCEPT", "MEASUREMENT_RUN"))

    condition_props = {"name": "실행 조건", "description": "모델, sampling, 두 arm, W mode와 cohort 조건.",
                       "standard_graph_role": "RCM_CONDITION", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                       "source_path": report_path, "source_sha256": report_sha}
    for key, value in conditions.items():
        if isinstance(value, (str, bool, int, float)):
            condition_props[key] = value
        elif isinstance(value, (list, dict)):
            condition_props[key] = canonical(value)
    condition_uid = stable_uid("condition", {"run": run_id, "conditions": conditions})
    nodes.append({"uid": condition_uid, "labels": ["Concept"], "properties": condition_props})
    relations.append(relation(run_uid, condition_uid, "HAS_CONCEPT", "RUN_CONDITION"))

    sources: dict[tuple[str, str], str] = {}
    def add_source(source: dict[str, str], purpose: str) -> str:
        key = (source["source_path"], source["source_sha256"])
        if key in sources:
            return sources[key]
        uid = stable_uid("source", {"path": key[0], "sha": key[1]})
        nodes.append({"uid": uid, "labels": ["Concept"], "properties": {
            "name": key[0], "description": purpose, "standard_graph_role": "RCM_SOURCE", "authority_class": "SECONDARY_AI",
            "record_lifecycle": "ACTIVE", **source, "source_binding_role": "MEASUREMENT_EVIDENCE"}})
        sources[key] = uid
        return uid

    protocol_uid = add_source(protocol, "Pinned protocol used to interpret the run.")
    relations.append(relation(run_uid, protocol_uid, "REFERENCES", "RUN_PROTOCOL"))
    by_id: dict[str, dict[str, str]] = {"report": {"source_path": report_path, "source_sha256": report_sha}, "protocol": protocol}
    for prior in report.get("prior_receipts", []):
        if not isinstance(prior, dict) or not isinstance(prior.get("id"), str):
            fail("prior receipt requires id")
        spec = source_spec(prior, f"prior receipt {prior['id']}")
        by_id[prior["id"]] = spec
        prior_uid = add_source(spec, str(prior.get("scope", "Prior measurement receipt")))
        relations.append(relation(run_uid, prior_uid, "REFERENCES", "PRIOR_MEASUREMENT_RECEIPT"))

    segment_uids: dict[str, str] = {}
    for segment in report.get("segments", []):
        sid = segment["id"]
        if not isinstance(sid, str) or not sid or sid in segment_uids:
            fail("invalid or duplicate segment id")
        src = source_spec(segment, "segment")
        uid = stable_uid("segment", {"run": run_id, "id": sid})
        props = {"name": sid, "standard_graph_role": "RCM_SEGMENT", "authority_class": "SECONDARY_AI",
                 "segment_id": sid, "segment_status": segment["status"], "description": segment["scope"], **src}
        count = segment["observed_calls"]
        if isinstance(count, bool) or not isinstance(count, int) or count < 0:
            fail("invalid segment response count")
        props["observed_calls"] = count
        segment_uids[sid] = uid
        nodes.append({"uid": uid, "labels": ["Concept"], "properties": props})
        relations.append(relation(run_uid, uid, "HAS_CONCEPT", "RUN_SEGMENT"))
        relations.append(relation(uid, add_source(src, "Managed segment evidence"), "HAS_SOURCE", "SEGMENT_SOURCE"))
        if "continues" in segment:
            parent = segment_uids.get(segment["continues"])
            if parent is None or parent == uid:
                fail("continuation must reference an earlier segment")
            relations.append(relation(uid, parent, "REFERENCES", "CONTINUES_SEGMENT"))

    metric_ids: set[str] = set()
    for item in metrics:
        if not isinstance(item, dict):
            fail("metric must be an object")
        metric_id, metric, unit, metric_status = item.get("id"), item.get("metric"), item.get("unit"), item.get("status")
        if not all(isinstance(value, str) and value for value in (metric_id, metric, unit, metric_status)):
            fail("metric id, metric, unit, status are required")
        if metric_id in metric_ids:
            fail("duplicate metric id")
        metric_ids.add(metric_id)
        if metric_status not in {"MEASURED", "NOT_MEASURED", "BLOCKED"}:
            fail("invalid metric status")
        has_value = "value" in item
        if metric_status == "MEASURED" and (not has_value or not numeric(item["value"])):
            fail(f"measured metric {metric_id} requires numeric value")
        if metric_status != "MEASURED" and has_value:
            fail(f"unavailable metric {metric_id} must omit value")
        if metric_status != "MEASURED" and not isinstance(item.get("reason"), str):
            fail(f"unavailable metric {metric_id} requires reason")
        if "source_path" in item or "source_sha256" in item:
            source = source_spec(item, f"metric {metric_id}")
        else:
            source_id = item.get("source_id", "report")
            if source_id not in by_id:
                fail(f"metric {metric_id} references unknown source id")
            source = by_id[source_id]
        metric_uid = stable_uid("metric", {"run": run_id, "id": metric_id})
        props: dict[str, object] = {"name": metric, "description": str(item.get("description", metric)),
                                    "standard_graph_role": "RCM_METRIC", "authority_class": "SECONDARY_AI", "record_lifecycle": "ACTIVE",
                                    "metric_id": metric_id, "metric_name": metric, "unit": unit, "measurement_status": metric_status,
                                    "source_path": source["source_path"], "source_sha256": source["source_sha256"]}
        for key in ("arm", "panel", "scope", "source_id", "reason"):
            if isinstance(item.get(key), str):
                props[key] = item[key]
        if has_value:
            props["value"] = item["value"]
        nodes.append({"uid": metric_uid, "labels": ["Concept"], "properties": props})
        for sid in item.get("segment_ids", []):
            if sid not in segment_uids:
                fail("unknown segment referenced by metric")
            relations.append(relation(metric_uid, segment_uids[sid], "REFERENCES", "MEASURED_DURING"))
        relations.append(relation(run_uid, metric_uid, "HAS_CONCEPT", "RUN_METRIC"))
        relations.append(relation(metric_uid, add_source(source, "Measurement evidence source."), "HAS_SOURCE", "METRIC_SOURCE"))

    for node in nodes:
        properties = node["properties"]
        properties.setdefault("claim_boundary", "SCOPED_MEASUREMENT_OBSERVATION_ONLY")
        properties.setdefault("projection_nonclaim", "STRUCTURAL_PROJECTION_ONLY_NOT_INDEPENDENT_PROOF_OF_ENERGY_ATTRIBUTION_BILLING_OR_EFFICACY")
    return {"schema_version": "hswm-routing-cost-measurement/v1", "bundle_uid": root_uid,
            "status": "MEASUREMENT_PROJECTION", "nonclaim": "STRUCTURAL_PROJECTION_ONLY_NOT_INDEPENDENT_PROOF_OF_ENERGY_ATTRIBUTION_BILLING_OR_EFFICACY",
            "authority_boundary": "Values are scoped observations. Unavailable metrics remain explicit non-values.",
            "artifact_bindings": [], "expected_counts": {"nodes": len(nodes), "relations": len(relations), "anchors": 0},
            "anchors": [], "nodes": nodes, "relations": relations}


def main() -> None:
    parser = argparse.ArgumentParser(description="Build one routing-cost measurement graph bundle")
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args()
    report_path = args.report.resolve()
    output_path = args.output.resolve()
    try:
        relative_report = report_path.relative_to(ROOT)
    except ValueError as error:
        raise ValueError("report must be inside the HSWM checkout") from error
    report = json.loads(report_path.read_text())
    bundle = build(report, str(relative_report), digest(report_path.read_bytes()))
    source_paths: dict[str, str] = {}
    for node in bundle["nodes"]:
        props = node["properties"]
        if isinstance(props.get("source_path"), str) and isinstance(props.get("source_sha256"), str):
            source_paths[props["source_path"]] = props["source_sha256"]
    source_paths[str(Path(__file__).resolve().relative_to(ROOT))] = digest(Path(__file__).read_bytes())
    for path, expected_sha in sorted(source_paths.items()):
        candidate = (ROOT / path).resolve()
        try:
            candidate.relative_to(ROOT)
        except ValueError as error:
            raise ValueError(f"bound source escapes HSWM checkout: {path}") from error
        if not candidate.is_file() or digest(candidate.read_bytes()) != expected_sha:
            raise ValueError(f"bound source missing or SHA-256 differs: {path}")
        bundle["artifact_bindings"].append({"path": path, "sha256": expected_sha})
    output_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"bundle": str(output_path.relative_to(ROOT)), "nodes": len(bundle["nodes"]), "relations": len(bundle["relations"]) }))


if __name__ == "__main__":
    main()
