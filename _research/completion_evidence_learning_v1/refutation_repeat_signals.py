"""Read-only signals from the two pinned quality-v2 repeat seeds."""

from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import re
from typing import Any

REGISTRATION = "hswm-refutation-repeat-signals/v1"
SEEDS = (20261105, 20261106)
PRIOR_RECEIPT = "834da8ba5fa1726ce4f6ebb0fc77ee719c5ce4b77b5aa2fcb9eea993fbb394bf"
TRACE_FIELDS = {"assemblySha256", "backendConfigurationSha256", "canonicalWrite", "contract", "executionId", "modelUsage", "observedStatus", "planSha256", "prediction", "requestContent", "responseContent", "selectionSha256", "traceContent", "transport", "uncertainty"}


def need(value: bool, message: str) -> None:
    if not value:
        raise ValueError(message)


def digest(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()


def load(path: Path) -> dict[str, Any]:
    need(path.is_file(), f"Missing file: {path}")
    return json.loads(path.read_text(encoding="utf8"))


def canonical(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def content(root: Path, descriptor: dict[str, Any]) -> dict[str, Any]:
    value, length = descriptor.get("sha256"), descriptor.get("byteLength")
    need(isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) and isinstance(length, int) and length >= 0, "Malformed content descriptor")
    path = root / "stores" / "frozen" / "objects" / value
    need(path.is_file() and path.stat().st_size == length and digest(path) == value, "CAS content mismatch")
    return load(path)


def check_wire(root: Path, wire_id: int, trace: dict[str, Any]) -> dict[str, Any]:
    need(TRACE_FIELDS <= set(trace) and trace["canonicalWrite"] is False, "Invalid trace")
    native_values = {}
    for side in ("request", "response"):
        native = content(root, trace["transport"][side])
        body, envelope = root / "wire" / f"{wire_id}-{side}.body", root / "wire" / f"{wire_id}-{side}.json"
        need(body.is_file() and envelope.is_file() and (root / "wire" / f"{wire_id}-tokens.json").is_file(), "Missing wire")
        need(json.loads(body.read_text()) == native, "Wire body/CAS mismatch")
        actual = load(envelope)
        need(actual == native if side == "request" else actual.get("response") == native, "Wire envelope/CAS mismatch")
        native_values[side] = native
    return native_values


def failed_wire(root: Path, wire_id: int, model: str) -> dict[str, Any] | None:
    request = root / "wire" / f"{wire_id}-request.body"
    response = root / "wire" / f"{wire_id}-response.body"
    request_json = root / "wire" / f"{wire_id}-request.json"
    response_json = root / "wire" / f"{wire_id}-response.json"
    if not all(path.is_file() for path in (request, response, request_json, response_json)):
        return None
    raw_request, raw_response = request.read_bytes(), response.read_bytes()
    request_value, response_value = json.loads(raw_request), json.loads(raw_response)
    need(load(request_json) == request_value and load(response_json).get("response") == response_value,
          "Failed wire body/envelope mismatch")
    need(response_value.get("model") == model, "Failed wire model differs")
    return {"requestSha256": sha256(raw_request).hexdigest(), "responseSha256": sha256(raw_response).hexdigest(),
            "requestBytes": len(raw_request), "responseBytes": len(raw_response)}


def row_signal(root: Path, expected: dict[str, str], uid: str, seed: int, model: str) -> dict[str, Any]:
    row = load(root / "rows" / f"{uid}-reasoned.json")
    need(row.get("label") == f"{uid}-reasoned" and row.get("caseId") == uid and row.get("split") == "test" and row.get("operator") == "reasoned", "Row cohort mismatch")
    stages, wires, analysis = row.get("stages"), row.get("wireIds"), row.get("analysis")
    if isinstance(stages, list) and [x.get("phase") for x in stages] == ["ANALYZE"] and isinstance(wires, list) and len(wires) == 1 and stages[0].get("result") is None and stages[0].get("error", {}).get("code") == "PREDICTION_INVALID":
        wire = failed_wire(root, wires[0], model)
        if wire is None:
            return {"seed": seed, "verdict": "UNCONFIRMED_FAILURE", "indices": [], "traceSha256": None,
                    "sourceBinding": "UNAVAILABLE_NO_NATIVE_TRACE", "questionBinding": "UNAVAILABLE_NO_NATIVE_TRACE",
                    "wire": None, "seedAgreement": None}
        return {"seed": seed, "verdict": "INVALID_OUTPUT", "indices": [], "traceSha256": None,
                "sourceBinding": "UNAVAILABLE_NO_NATIVE_TRACE", "questionBinding": "UNAVAILABLE_NO_NATIVE_TRACE",
                "wire": wire, "seedAgreement": None}
    need(isinstance(stages, list) and [x.get("phase") for x in stages] == ["ANALYZE", "CLASSIFY"] and isinstance(wires, list) and len(wires) == 2 and len(set(wires)) == 2, "Two-stage row mismatch")
    need(isinstance(analysis, dict) and set(analysis) == {"text", "traceSha256"}, "Analysis handoff mismatch")
    source_hash = None
    for index, (stage, wire_id) in enumerate(zip(stages, wires, strict=True)):
        need(stage.get("error") is None and isinstance(stage.get("result"), dict), "Incomplete stage")
        trace = stage["result"]["execution"]["trace"]
        wire = check_wire(root, wire_id, trace)
        request = content(root, trace["requestContent"])
        original = content(root, trace["traceContent"])
        expected_trace = {key: value for key, value in trace.items() if key != "traceContent"}
        need(original == expected_trace, "TraceContent/CAS mismatch")
        event = json.loads(request["assembly"]["payload"]["event"])
        frame, = request["assembly"]["payload"]["frames"]
        evidence, = [item for item in frame["roles"] if item["role"] == "evidence"]
        current = sha256(evidence["contentUtf8"].encode()).hexdigest()
        need(current == evidence["contentSha256"] == expected["sourceSha256"], "Source hash mismatch")
        need(sha256(event["question"].encode()).hexdigest() == expected["questionSha256"], "Question hash mismatch")
        need(trace["executionId"] == request["executionId"], "Execution mismatch")
        need(wire["request"].get("model") == model and wire["request"].get("seed") == seed, "Provider seed/model mismatch")
        messages = wire["request"].get("messages")
        need(isinstance(messages, list) and messages == [{"role": "user", "content": request["prompt"]}], "Provider prompt/native request mismatch")
        need(evidence["contentUtf8"] in request["prompt"], "Evidence frame not bound to provider prompt")
        if index == 0:
            need(event["phase"] == "ANALYZE" and trace["uncertainty"] == analysis["text"] and trace["traceContent"]["sha256"] == analysis["traceSha256"], "Analysis trace mismatch")
            source_hash = current
        else:
            need(event["phase"] == "JUDGE" and event["analysis"] == analysis and evidence["contentSha256"] == source_hash, "Judge handoff mismatch")
    trace = stages[1]["result"]["execution"]["trace"]
    response = content(root, trace["transport"]["response"])
    answer = json.loads(response["choices"][0]["message"]["content"])
    need(response.get("model") == model and answer["prediction"] == trace["prediction"] and answer["uncertainty"] == trace["uncertainty"], "Response mismatch")
    body = answer["uncertainty"]
    indices = [] if body == "EVIDENCE: none" else [int(value.strip()) for value in body.removeprefix("EVIDENCE:").split(",")]
    need(body.startswith("EVIDENCE:") and len(indices) == len(set(indices)) and all(value >= 0 for value in indices), "Invalid certificate")
    return {"seed": seed, "verdict": answer["prediction"], "indices": indices, "traceSha256": trace["traceContent"]["sha256"],
            "sourceBinding": "VERIFIED_NATIVE_TRACE", "questionBinding": "VERIFIED_NATIVE_TRACE", "wire": None,
            "seedAgreement": None}


def condition(root: Path, seed: int) -> dict[str, Any]:
    child = root / f"seed-{seed}"
    plan_path, model_path = child / "plan.json", child / "model.json"
    plan, model = load(plan_path), load(model_path)
    need(plan.get("contract") == "hswm-repeat-sampling/v1" and plan.get("sampling", {}).get("seed") == seed and plan.get("root") == str(child) and plan.get("parentRoot") == str(root), "Child condition mismatch")
    return {"seed": seed, "root": str(child), "planSha256": digest(plan_path), "modelSha256": digest(model_path), "modelId": model.get("id"), "modelRoot": model.get("registration", {}).get("data", [{}])[0].get("root"), "programsSha256": sha256(canonical(plan.get("programs"))).hexdigest(), "transport": plan.get("transport"), "presentation": plan.get("presentation"), "maxTokens": plan.get("maxTokens"), "sampling": plan.get("sampling")}


def repeat_signals(root: Path, expected_cases: dict[str, dict[str, str]]) -> dict[str, Any]:
    """Return validated semantic predictions without gold or aggregate metrics."""
    need(isinstance(root, Path) and isinstance(expected_cases, dict) and expected_cases, "Invalid API input")
    for uid, expected in expected_cases.items():
        need(isinstance(uid, str) and isinstance(expected, dict) and set(expected) == {"sourceSha256", "questionSha256"} and all(isinstance(value, str) and len(value) == 64 for value in expected.values()), "Invalid expected case")
    root = root.resolve()
    plan_path, summary_path = root / "plan.json", root / "summary.json"
    plan, summary = load(plan_path), load(summary_path)
    need(plan.get("contract") == "hswm-repeat-sampling/v1" and tuple(plan.get("seeds", [])) == SEEDS and set(plan.get("caseIds", [])) == set(expected_cases), "Repeat cohort mismatch")
    parent = Path(plan["archivedParent"])
    need(parent.is_absolute() and digest(parent / "summary.json") == plan.get("parentSummarySha256"), "Archived parent mismatch")
    receipt = load(Path(__file__).resolve().parent / "receipts" / f"{PRIOR_RECEIPT}.json")
    summaries = receipt.get("sourceSummarySha256")
    need(isinstance(summaries, dict) and summaries.get(".hswm-local/judgment-quality-v2/summary.json") == digest(parent / "summary.json") and
          summaries.get(".hswm-local/repeat-sampling-20261115/summary.json") == digest(summary_path), "Prior receipt summary pins differ")
    conditions = [condition(root, seed) for seed in SEEDS]
    fields = ("modelId", "modelRoot", "programsSha256", "transport", "presentation", "maxTokens")
    need(all(conditions[0][field] == conditions[1][field] for field in fields), "Repeat seed conditions differ")
    need(summary.get("status") == "VERIFIED_NATIVE_REPEAT_SAMPLING" and summary.get("nativeWireVerified") is True and summary.get("wMode") == "FROZEN_AUDIT", "Unverified repeat summary")
    signals = {uid: [row_signal(Path(item["root"]), expected_cases[uid], uid, item["seed"], item["modelId"]) for item in conditions] for uid in sorted(expected_cases)}
    for values in signals.values():
        valid = all(value["verdict"] not in {"INVALID_OUTPUT", "UNCONFIRMED_FAILURE"} for value in values)
        agreement = valid and values[0]["verdict"] == values[1]["verdict"] and values[0]["indices"] == values[1]["indices"]
        for value in values:
            value["seedAgreement"] = agreement if valid else None
    return {"signals": signals, "conditions": {"registration": REGISTRATION, "priorReceipt": PRIOR_RECEIPT, "repeatPlanSha256": digest(plan_path), "repeatSummarySha256": digest(summary_path), "archivedParent": str(parent), "archivedParentSummarySha256": plan["parentSummarySha256"], "comparability": "MATCHED_REPEAT_SEED_CONDITIONS", "seedRuns": conditions, "archivedProgramComparison": "NOT_REQUIRED_FOR_REPEAT_COMPARABILITY"}}
