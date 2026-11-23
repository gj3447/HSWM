#!/usr/bin/env python3
"""Recover passive client transport spans from an interrupted routing-cost run.

Legacy transport clocks map ordered HTTP paths and timestamps onto the frozen
schedule. Current clocks bind each pair to the actual durable completion
request and its arm-local wire number. Earlier saved wires stay outside a new
clock's measurement.  A saved row proves the expected case/operator; an orphan wire
pair is recorded as generated without a row.  It never calls the model.

For a continuation, pass the complete original plan through ``--original-plan``
and its fresh ``CONTINUATION/continuation`` child directory through
``--children-root``.  Pass the prior output's ``next_operation_start`` through
``--operation-start``.  The new run starts child wire numbering at one while
its passive transport records are mapped to the selected schedule suffix.
``--prior`` checks plan identity and adjacency to the prior verified schedule interval.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import sys
from typing import Any


ARMS = ("always_reasoned", "fixed_router")
TOKENIZE = "/tokenize"
COMPLETION = "/v1/chat/completions"
MARKERS = re.compile(r"\b(?:no|not|never|without|less|more|than|higher|lower|increase(?:d)?|decrease(?:d)?)\b", re.I)


def die(message: str) -> None:
    raise ValueError(message)


def read(path: Path) -> Any:
    return json.loads(path.read_text("utf-8"))


def digest(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()


def route(question: str) -> str:
    words = re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", question)
    return "direct" if len(words) <= 8 and not re.search(r"\d", question) and not MARKERS.search(question) else "reasoned"


def frozen_schedule(cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    positions: dict[str, int] = defaultdict(int)
    output = []
    seen = set()
    for case in cases:
        case_id = case.get("id")
        if not isinstance(case_id, str) or not case_id or case_id in seen:
            die("frozen schedule has a missing or duplicate case ID")
        seen.add(case_id)
        panel = case.get("panel")
        if panel not in {"primary", "trigger"}:
            die(f"case {case.get('id')} has invalid panel")
        position = positions[panel]
        positions[panel] += 1
        arm_order = list(ARMS) if position % 2 == 0 else list(reversed(ARMS))
        for arm in arm_order:
            operator = "reasoned" if arm == "always_reasoned" else route(case["question"])
            output.append({"arm": arm, "case_id": case["id"], "panel": panel, "operator": operator,
                           "label": f"{case['id']}-{operator}", "pair_position": position,
                           "pair_order": arm_order})
    return output


def transport_requests(records: list[dict[str, Any]]) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    if len(records) % 2:
        die("transport record count is not a whole tokenize/completion request pair count")
    output = []
    previous_end = -1.0
    for index in range(0, len(records), 2):
        token, completion = records[index:index + 2]
        if token.get("method") != "POST" or token.get("path") != TOKENIZE or completion.get("method") != "POST" or completion.get("path") != COMPLETION:
            die(f"transport request {index // 2} has unexpected request order")
        if token.get("statusCode") != 200 or completion.get("statusCode") != 200 or token.get("error") is not None or completion.get("error") is not None:
            die(f"transport request {index // 2} is not a complete successful HTTP pair")
        ordered = [token.get("created"), token.get("complete"), completion.get("created"), completion.get("complete")]
        times = [value.get("monotonicMs") if isinstance(value, dict) else None for value in ordered]
        if any(type(value) not in (int, float) or not math.isfinite(value) for value in times):
            die(f"transport request {index // 2} has missing or invalid monotonic timing")
        first, token_end, completion_start, last = times
        if not (previous_end <= first <= token_end <= completion_start <= last and first < last):
            die(f"transport request {index // 2} has overlapping or unordered request timing")
        previous_end = last
        output.append((token, completion))
    return output


def local_wire_index(children_root: Path, bind_body: bool = False) -> tuple[dict[tuple[str, str], list[dict[str, Any]]], dict[tuple[str, int], dict[str, Any]]]:
    by_label: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    by_arm_number: dict[tuple[str, int], dict[str, Any]] = {}
    for arm in ARMS:
        child = children_root / arm
        if not child.is_dir():
            die(f"missing child directory for {arm}")
        rows = {}
        for row_file in (child / "rows").glob("*.json"):
            row = read(row_file)
            if row.get("caseId") in rows:
                die(f"duplicate saved row {arm}/{row.get('caseId')}")
            rows[row.get("caseId")] = row
        for response_path in sorted((child / "wire").glob("*-response.json"), key=lambda item: int(item.name.split("-", 1)[0])):
            wire_id = int(response_path.name.split("-", 1)[0])
            request_path = child / "wire" / f"{wire_id}-request.json"
            body_path = child / "wire" / f"{wire_id}-response.body"
            if not request_path.is_file() or not body_path.is_file():
                die(f"incomplete wire {arm}/{wire_id}")
            envelope = read(response_path)
            raw = json.loads(body_path.read_text("utf-8"))
            if envelope.get("response") != raw or not isinstance(envelope.get("label"), str):
                die(f"raw response or label mismatch {arm}/{wire_id}")
            item = {"arm": arm, "id": wire_id, "label": envelope["label"], "request_sha256": digest(request_path),
                    "response_sha256": digest(response_path), "response_body_sha256": digest(body_path),
                    "provider_elapsed_ms": envelope.get("elapsedMs")}
            if bind_body:
                request_body = child / "wire" / f"{wire_id}-request.body"
                if json.loads(request_body.read_bytes()) != read(request_path):
                    die(f"raw request body does not match the envelope for {arm}/{wire_id}")
                item["request_body_sha256"] = digest(request_body)
            if (arm, wire_id) in by_arm_number:
                die(f"duplicate wire {arm}/{wire_id}")
            by_arm_number[(arm, wire_id)] = item
            by_label[(arm, item["label"])].append(item)
        for row in rows.values():
            actual = [by_arm_number.get((arm, number)) for number in row.get("wireIds", [])]
            if not actual or any(item is None for item in actual) or any(item["label"] != row.get("label") for item in actual):
                die(f"saved row has invalid wire IDs {arm}/{row.get('caseId')}")
    return by_label, by_arm_number


def bind_transport_wires(requests, wires_by_number):
    measured = defaultdict(list)
    order = []
    seen = set()
    for token, completion in requests:
        identity = completion.get("wire")
        if not isinstance(identity, dict) or identity != token.get("wire"):
            die("tokenize and completion timing do not identify the same routing wire")
        arm, number = identity.get("arm"), identity.get("number")
        if arm not in ARMS or type(number) is not int or number < 1:
            die("transport timing has an invalid routing wire identity")
        key = (arm, number)
        wire = wires_by_number.get(key)
        if wire is None or key in seen:
            die("transport timing refers to an unknown or duplicate routing wire")
        token_body_digest = token.get("bodySha256")
        if (identity.get("label") != wire["label"] or
            identity.get("requestSha256") != wire["request_body_sha256"] or
            completion.get("bodySha256") != wire["request_body_sha256"] or
            not isinstance(token_body_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", token_body_digest)):
            die("transport timing differs from the exact sent routing request")
        seen.add(key)
        measured[(arm, wire["label"])].append(wire)
        order.append(key)
    return measured, order


def observed_operations(schedule: list[dict[str, Any]], start: int, wire_by_label: dict[tuple[str, str], list[dict[str, Any]]],
                        expected_request_count: int) -> list[dict[str, Any]]:
    selected: list[dict[str, Any]] = []
    request_count = 0
    for operation in schedule[start:]:
        wires = wire_by_label.get((operation["arm"], operation["label"]), [])
        if not wires:
            break
        if request_count + len(wires) > expected_request_count:
            die("observed wire count ends inside an operation")
        selected.append(operation)
        request_count += len(wires)
        if request_count == expected_request_count:
            break
    if request_count != expected_request_count:
        die("frozen schedule cannot account for every passive transport request")
    return selected


def load_prior(path: Path, start: int, plan_sha256: str, schedule: list[dict[str, Any]]) -> str:
    data = path.read_bytes()
    previous = json.loads(data)
    if previous.get("schema") != "hswm-routing-cost-segment-transport/v1":
        die("prior segment has unsupported schema")
    if previous.get("root_plan_sha256") != plan_sha256:
        die("prior segment belongs to a different frozen plan")
    first = previous.get("operation_start")
    if type(first) is not int or not 0 <= first < start or previous.get("next_operation_start") != start:
        die("prior segment is not adjacent to the requested operation start")
    operations = previous.get("operations")
    if not isinstance(operations, list) or len(operations) != start - first or previous.get("operation_count") != len(operations):
        die("prior segment does not cover its declared schedule interval")
    for index, operation in enumerate(operations, first):
        planned = schedule[index]
        keys = ("arm", "case_id", "panel", "operator", "label")
        if not isinstance(operation, dict) or operation.get("schedule_index") != index or any(operation.get(key) != planned[key] for key in keys):
            die("prior segment differs from the frozen operation sequence")
    return sha256(data).hexdigest()


def plan_file(value: Path) -> Path:
    if value.is_file():
        return value
    for name in ("plan.json", "recovery-plan.json", "original-plan.json"):
        candidate = value / name
        if candidate.is_file():
            return candidate
    die(f"no plan JSON found at {value}")


def segment(root: Path, start: int, output: Path, prior: Path | None, original_plan: Path | None,
            children_root: Path | None, clock_path: Path | None) -> dict[str, Any]:
    if output.exists():
        die("segment output exists")
    plan_path = plan_file(original_plan) if original_plan else root / "live-cost" / "plan.json"
    clock_file = clock_path if clock_path else root / "run-transport-clock.json"
    child_root = children_root if children_root else root / "live-cost"
    plan_bytes = plan_path.read_bytes()
    plan, clock = json.loads(plan_bytes), read(clock_file)
    plan_sha256 = sha256(plan_bytes).hexdigest()
    bound = clock.get("contract") == "hswm-routing-cost-transport-clock/v2"
    if plan.get("contract") != "hswm-live-routing-cost/v1" or not (bound or clock.get("contract") == "hswm-routing-cost-transport-clock/v1"):
        die("unsupported routing plan or transport clock")
    schedule = frozen_schedule(plan.get("cases", []))
    requests = transport_requests(clock.get("records", []))
    if start < 0 or start >= len(schedule):
        die("operation start does not fit the frozen schedule")
    wire_by_label, wires_by_number = local_wire_index(child_root, bind_body=bound)
    if bound:
        measured, observed_order = bind_transport_wires(requests, wires_by_number)
    else:
        if len(wires_by_number) != len(requests):
            die("passive transport request count differs from saved child wire count")
        measured, observed_order = wire_by_label, None
    selected = observed_operations(schedule, start, measured, len(requests))
    prior_sha256 = load_prior(prior, start, plan_sha256, schedule) if prior else None
    operations = []
    request_offset = 0
    for relative, planned in enumerate(selected):
        key = (planned["arm"], planned["label"])
        wires = sorted(measured[key], key=lambda item: item["id"])
        item = {**planned, "wire_ids": [wire["id"] for wire in wires], "wires": wires}
        row_path = child_root / item["arm"] / "rows" / f"{item['label']}.json"
        row = read(row_path) if row_path.is_file() else None
        item["row_status"] = "ROW_SAVED" if row is not None else "ORPHAN_GENERATED"
        all_wire_ids = [wire["id"] for wire in sorted(wire_by_label[key], key=lambda wire: wire["id"])]
        if row is not None and (row.get("operator") != item["operator"] or row.get("wireIds") != all_wire_ids):
            die(f"saved row differs from frozen operation {item['arm']}/{item['case_id']}")
        if bound:
            if observed_order[request_offset:request_offset + len(wires)] != [(item["arm"], wire["id"]) for wire in wires]:
                die("transport timing order differs from the frozen routing operation order")
            item["transport_coverage"] = "COMPLETE_SAVED_OPERATION" if row is not None and item["wire_ids"] == all_wire_ids else "OBSERVED_COMPLETIONS_ONLY"
        item["row_sha256"] = digest(row_path) if row is not None else None
        operation_requests = requests[request_offset:request_offset + len(wires)]
        request_offset += len(wires)
        start_time, end_time = operation_requests[0][0]["created"], operation_requests[-1][1]["complete"]
        transport_ms = end_time["monotonicMs"] - start_time["monotonicMs"]
        if transport_ms <= 0:
            die(f"invalid transport interval {relative}")
        operations.append({**item, "schedule_index": start + relative,
                           "transport": {"absolute_start_utc": start_time["utc"], "absolute_end_utc": end_time["utc"],
                                         "absolute_start_monotonic_ms": start_time["monotonicMs"],
                                         "absolute_end_monotonic_ms": end_time["monotonicMs"],
                                         "span_ms": transport_ms,
                                         "request_pairs": [{"tokenize": token, "completion": completion} for token, completion in operation_requests]}})
    groups: dict[str, dict[str, Any]] = {}
    for operation in operations:
        group = groups.setdefault(f"{operation['arm']}:{operation['panel']}", {"operations": 0, "saved_rows": 0, "orphans": 0, "transport_ms": 0.0})
        group["operations"] += 1
        group["saved_rows"] += operation["row_status"] == "ROW_SAVED"
        group["orphans"] += operation["row_status"] == "ORPHAN_GENERATED"
        group["transport_ms"] += operation["transport"]["span_ms"]
    next_start = start + len(operations)
    if bound and operations and operations[-1]["row_status"] == "ORPHAN_GENERATED":
        last = operations[-1]
        if len(wire_by_label[(last["arm"], last["label"])]) < 2:
            next_start = last["schedule_index"]
    mapping = ("exact Undici completion body digest and tagged arm-local wire ordinal in frozen schedule order" if bound else
               "passive clock order, frozen schedule, and per-child sequential wire IDs; the passive clock has no request-body digest")
    timing = ("Client transport spans cover only the recorded requests in this clock. Unmeasured calls in a resumed operation remain outside the span." if bound else
              "client transport spans start at tokenizer request creation and end at final completion body receipt. Native end-to-end timing is unavailable because run-events.json was not written. Provider/server energy requires separate meter integration.")
    result = {
        "schema": "hswm-routing-cost-segment-transport/v1",
        "created_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "artifact_root": str(root), "children_root": str(child_root), "original_plan": str(plan_path),
        "root_plan_sha256": plan_sha256, "transport_clock": str(clock_file), "transport_clock_sha256": digest(clock_file),
        **({"prior_segment_sha256": prior_sha256} if prior_sha256 is not None else {}),
        "operation_start": start, "operation_count": len(operations), "next_operation_start": next_start,
        "scheduled_operation_count": len(schedule), "operations": operations, "groups": groups,
        "mapping_basis": mapping,
        "timing_units": {"absolute_utc": "RFC3339 UTC string", "monotonic": "milliseconds since transport-clock start", "span_ms": "milliseconds"},
        "timing_limitations": timing,
    }
    output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with output.open("x", encoding="utf-8") as handle:
        handle.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact_root", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--operation-start", type=int, default=0)
    parser.add_argument("--prior", type=Path)
    parser.add_argument("--original-plan", type=Path,
                        help="complete original plan file or a directory containing it")
    parser.add_argument("--children-root", type=Path,
                        help="child directory containing always_reasoned/ and fixed_router/")
    parser.add_argument("--clock", type=Path, help="passive run-transport-clock JSON")
    args = parser.parse_args()
    result = segment(args.artifact_root.resolve(), args.operation_start, args.output.resolve(), args.prior.resolve() if args.prior else None,
                     args.original_plan.resolve() if args.original_plan else None,
                     args.children_root.resolve() if args.children_root else None,
                     args.clock.resolve() if args.clock else None)
    print(json.dumps({"status": "RECOVERED", "operations": result["operation_count"], "next_operation_start": result["next_operation_start"], "groups": result["groups"]}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(json.dumps({"status": "UNAVAILABLE", "error_type": type(error).__name__, "detail": str(error)}), file=sys.stderr)
        raise SystemExit(2)
