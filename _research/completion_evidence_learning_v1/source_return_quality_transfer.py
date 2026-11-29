"""Read the fixed quality-v2 archive for a development-transfer cohort.

The loader is deliberately read-only.  Each call re-hashes the fixed archive
files before reopening the historical native content.  It retains full
historical references for a later scorer, while this module only verifies
provenance, execution shape, and cohort eligibility.  It does not calculate
correctness, citation recovery, or any aggregate result.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from source_return_diagnosis import second_stage
from source_return_replay import DEV_CASES, object_json as _load_object, pinned_json, read_analysis, require


REGISTRATION = "hswm-source-return-quality-transfer/v1"
QUALITY_PINS = {
    "plan.json": "e72f1cada2ed5e903f24f57f11d2031cfc15c831cecfa72f6fa5a32eda88d052",
    "summary.json": "7d30ee78c25948e22f2c4c8ffd023d814fd1baaf65b0e9218ac9164e46e37921",
    "frozen.json": "4ad5439e8c7f4239d83675aa18647b98b5c54430e500b876290c1c1614622dcd",
    "model.json": "7dd779673c3967e0245b2c8e98796f0d26695a70bc9aca8ad975e21c2a4eb6b4",
    "access.json": "37fe79b35f7568308d674aeac6008293ddf5b982f19b466e92ce5fea5f202241",
    "selection.json": "247a1348126a762cbd692ee3f9d8ffe750db65c38bfa64d7889d5e7fe7bf99a5",
}
EXPOSED_REPAIR_CASE_IDS = frozenset(DEV_CASES)
OPERATOR = "reasoned"
_TRACE_KEYS = {
    "assemblySha256", "backendConfigurationSha256", "canonicalWrite", "contract",
    "executionId", "modelUsage", "observedStatus", "planSha256", "prediction",
    "requestContent", "responseContent", "selectionSha256", "traceContent",
    "transport", "uncertainty",
}


def _pinned_json(root: Path, name: str) -> dict[str, Any]:
    return pinned_json(root / name, QUALITY_PINS[name])


def _eligible_cases(plan: dict[str, Any]) -> list[dict[str, Any]]:
    require(plan.get("contract") == "hswm-short-judgment/v2", "Unexpected quality contract")
    cases = plan.get("cases")
    require(isinstance(cases, list) and len(cases) == 50, "Unexpected quality cohort size")
    by_id = {case.get("id"): case for case in cases}
    require(len(by_id) == len(cases), "Duplicate quality case ID")
    test = [case for case in cases if case.get("split") == "test"]
    require(len(test) == 30, "Expected exactly thirty completed quality test cases")
    require(EXPOSED_REPAIR_CASE_IDS <= set(by_id), "Missing exposed repair case")
    exposed = [by_id[case_id] for case_id in EXPOSED_REPAIR_CASE_IDS]
    require(all(case.get("split") == "test" for case in exposed), "Repair case is not in quality test cohort")
    excluded_groups = {case["group"] for case in exposed}
    excluded_documents = {case["documentId"] for case in exposed}
    excluded_claims = {case["claimId"] for case in exposed}
    kept = [case for case in test if case["id"] not in EXPOSED_REPAIR_CASE_IDS]
    require(len(kept) == 18, "Expected exactly eighteen transfer cases")
    require(not ({case["group"] for case in kept} & excluded_groups), "Transfer group overlaps exposed repair cohort")
    require(not ({case["documentId"] for case in kept} & excluded_documents), "Transfer document overlaps exposed repair cohort")
    require(not ({case["claimId"] for case in kept} & excluded_claims), "Transfer claim overlaps exposed repair cohort")
    require(len({case["group"] for case in kept}) == len(kept), "Transfer cohort repeats a group")
    require(len({case["documentId"] for case in kept}) == len(kept), "Transfer cohort repeats a document")
    require(len({case["claimId"] for case in kept}) == len(kept), "Transfer cohort repeats a claim")
    return sorted(kept, key=lambda case: case["id"])


def _validate_wire(root: Path, wire_id: int, trace: dict[str, Any]) -> None:
    require(type(wire_id) is int and wire_id > 0, "Invalid wire ID")
    require(_TRACE_KEYS <= set(trace), "Incomplete historical trace")
    require(trace["canonicalWrite"] is False, "AUDIT trace unexpectedly wrote canonical state")
    request = _load_object(root, trace["transport"]["request"])
    response = _load_object(root, trace["transport"]["response"])
    for side, native in (("request", request), ("response", response)):
        body = root / "wire" / f"{wire_id}-{side}.body"
        listed = root / "wire" / f"{wire_id}-{side}.json"
        tokens = root / "wire" / f"{wire_id}-tokens.json"
        require(body.is_file() and listed.is_file() and tokens.is_file(), "Missing wire material")
        require(json.loads(body.read_text(encoding="utf-8")) == native, "Wire body/native content mismatch")
        listed_value = json.loads(listed.read_text(encoding="utf-8"))
        require(listed_value == native if side == "request" else listed_value.get("response") == native,
                "Wire JSON/native content mismatch")


def _validate_row(root: Path, reference: dict[str, Any]) -> dict[str, Any]:
    path = root / "rows" / f"{reference['id']}-{OPERATOR}.json"
    require(path.is_file(), f"Missing completed row: {path.name}")
    row = json.loads(path.read_text(encoding="utf-8"))
    require(row.get("label") == f"{reference['id']}-{OPERATOR}" and row.get("caseId") == reference["id"],
            "Row case identity mismatch")
    require(row.get("split") == "test" and row.get("operator") == OPERATOR, "Row cohort/operator mismatch")
    stages = row.get("stages")
    wire_ids = row.get("wireIds")
    require(isinstance(stages, list) and [stage.get("phase") for stage in stages] == ["ANALYZE", "CLASSIFY"],
            "Unexpected two-stage historical form")
    require(isinstance(wire_ids, list) and len(wire_ids) == 2 and len(set(wire_ids)) == 2,
            "Unexpected two-stage wire form")
    require(all(stage.get("error") is None and isinstance(stage.get("result"), dict) for stage in stages),
            "Transfer row has no completed stages")
    analysis = row.get("analysis")
    require(isinstance(analysis, dict) and set(analysis) == {"text", "traceSha256"}, "Unexpected analysis shape")
    for wire_id, stage in zip(wire_ids, stages, strict=True):
        trace = stage["result"]["execution"]["trace"]
        _validate_wire(root, wire_id, trace)
        require(trace["executionId"] == _load_object(root, trace["requestContent"])["executionId"],
                "Trace/request execution mismatch")
    question, document_id, sentences, analysis_text, source_hash, _source_bytes = read_analysis(root, row)
    require((question, document_id, sentences, analysis_text) ==
            (reference["question"], reference["documentId"], reference["sentences"], row["analysis"]["text"]),
            "Reusable analysis reader disagrees with quality-v2 provenance")
    _indices, judge_hash = second_stage(root, row, question, source_hash, len(sentences))
    require(judge_hash == stages[1]["result"]["execution"]["trace"]["traceContent"]["sha256"],
            "Reasoned second-stage trace mismatch")
    return row


def transfer_rows(quality_root: Path) -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    """Return 18 pinned reasoned rows and their full quality-plan references.

    Each call is an atomic read re-observation of the six pinned archive files
    and the referenced CAS/wire trace.  It makes no evaluation decision.  A
    scorer may read ``expected`` and ``rationales`` only after it has produced
    its candidate selections.
    """
    require(isinstance(quality_root, Path), "quality_root must be a pathlib.Path")
    root = quality_root.resolve()
    plan = _pinned_json(root, "plan.json")
    for name in ("summary.json", "frozen.json", "model.json", "access.json", "selection.json"):
        _pinned_json(root, name)
    records: list[tuple[str, dict[str, Any], dict[str, Any]]] = []
    for reference in _eligible_cases(plan):
        row = _validate_row(root, reference)
        for stage, program in zip(row["stages"], ("direct", "reasoned"), strict=True):
            trace = stage["result"]["execution"]["trace"]
            request = _load_object(root, trace["requestContent"])
            frame, = request["assembly"]["payload"]["frames"]
            require(frame["relation"]["semantic"]["semanticText"] == plan["programs"][program],
                    "Trace program differs from the fixed historical plan")
        records.append((reference["id"], row, reference))
    require(len(records) == 18, "Incomplete transfer row set")
    return records
