"""Durable, bounded BASELINE -> RESOLVE -> CONTROL review loop."""

from __future__ import annotations

import copy
import fcntl
import json
import os
import tempfile
from collections.abc import Callable
from hashlib import sha256
from pathlib import Path
from typing import Any

VERSION = "review-loop-engine/v1"
STAGES = ("BASELINE", "RESOLVE", "CONTROL")


def _wire(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def _hash(value: object) -> str:
    return sha256(_wire(value)).hexdigest()


def _need(value: bool, message: str) -> None:
    if not value:
        raise ValueError(message)


def _valid_inputs(
    identity: str, case_ids: list[str], total_budget: int, step_limit: int | None = None
) -> None:
    _need(isinstance(identity, str) and identity, "invalid identity")
    _need(
        isinstance(case_ids, list)
        and case_ids
        and all(isinstance(x, str) and x for x in case_ids)
        and len(case_ids) == len(set(case_ids)),
        "invalid case_ids",
    )
    _need(type(total_budget) is int and total_budget >= 0, "invalid total_budget")
    _need(step_limit is None or type(step_limit) is int and step_limit >= 0, "invalid step_limit")


def _fresh(identity: str, case_ids: list[str], total_budget: int) -> dict[str, Any]:
    return {
        "version": VERSION,
        "identity": identity,
        "case_ids": case_ids,
        "total_budget": total_budget,
        "used_budget": 0,
        "events": [],
        "cases": {
            uid: {
                "status": "PENDING",
                "next_stage": STAGES[0],
                "blocked_reason": None,
                "failed_stage": None,
                "results": {},
            }
            for uid in case_ids
        },
    }


def _event_hash(event: dict[str, Any]) -> str:
    return _hash({key: value for key, value in event.items() if key != "event_hash"})


def _replay(state: dict[str, Any]) -> None:
    _need(state.get("version") == VERSION, "state version mismatch")
    _valid_inputs(state.get("identity"), state.get("case_ids"), state.get("total_budget"))
    cases = {
        uid: {
            "status": "PENDING",
            "next_stage": STAGES[0],
            "blocked_reason": None,
            "failed_stage": None,
            "results": {},
        }
        for uid in state["case_ids"]
    }
    previous, used = None, 0
    for sequence, event in enumerate(state.get("events", []), 1):
        _need(
            event.get("sequence") == sequence
            and event.get("previous_hash") == previous
            and event.get("event_hash") == _event_hash(event),
            "event chain mismatch",
        )
        uid, stage, kind = event.get("uid"), event.get("stage"), event.get("kind")
        _need(
            uid in cases and stage in STAGES and kind in {"BLOCKED", "SUCCEEDED", "FAILED"}, "invalid event"
        )
        case = cases[uid]
        _need(
            event.get("prior_status") == case["status"]
            and event.get("prior_stage") == case["next_stage"]
            and case["status"] not in {"VERIFIED", "FAILED"}
            and stage == case["next_stage"],
            "event state mismatch",
        )
        if kind == "BLOCKED":
            _need(
                isinstance(event.get("reason"), str)
                and event["reason"]
                and event.get("result") is None
                and event.get("used_budget") == used,
                "blocked event mismatch",
            )
            _need(
                event.get("next_status") == "BLOCKED" and event.get("result_digest") is None,
                "blocked projection mismatch",
            )
            case.update(status="BLOCKED", blocked_reason=event["reason"])
        else:
            _need(
                isinstance(event.get("result"), dict)
                and event.get("result_digest") == _hash(event["result"])
                and event["result"].get("ok") == (kind == "SUCCEEDED"),
                "result event mismatch",
            )
            used += 1
            case["results"][stage] = event["result"]
            if kind == "FAILED":
                case.update(status="FAILED", next_stage=None, blocked_reason=None, failed_stage=stage)
            else:
                next_stage = STAGES[STAGES.index(stage) + 1] if stage != STAGES[-1] else None
                case.update(
                    status="VERIFIED" if next_stage is None else "PENDING",
                    next_stage=next_stage,
                    blocked_reason=None,
                )
            _need(
                event.get("used_budget") == used and event.get("next_status") == case["status"],
                "event budget/status mismatch",
            )
        previous = event["event_hash"]
    _need(
        state.get("used_budget") == used and used <= state["total_budget"] and state.get("cases") == cases,
        "state projection mismatch",
    )


def verify_state(
    state_path: Path, identity: str, case_ids: list[str], total_budget: int = 21
) -> dict[str, Any]:
    _valid_inputs(identity, case_ids, total_budget)
    _need(state_path.is_file(), "state file missing")
    state = json.loads(state_path.read_text(encoding="utf8"))
    _replay(state)
    _need(
        (state["identity"], state["case_ids"], state["total_budget"]) == (identity, case_ids, total_budget),
        "state input mismatch",
    )
    _need(
        state.get("status") == _status(state, state.get("status") == "PAUSED_STEP_LIMIT"),
        "state status mismatch",
    )
    return state


def _save(path: Path, state: dict[str, Any]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".review-loop-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(_wire(state))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
        parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent_fd)
        finally:
            os.close(parent_fd)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def _append(
    state: dict[str, Any],
    uid: str,
    stage: str,
    kind: str,
    result: dict[str, Any] | None = None,
    reason: str | None = None,
) -> None:
    case = state["cases"][uid]
    used = state["used_budget"] + (kind != "BLOCKED")
    next_status = (
        "BLOCKED"
        if kind == "BLOCKED"
        else "FAILED"
        if kind == "FAILED"
        else "VERIFIED"
        if stage == STAGES[-1]
        else "PENDING"
    )
    event = {
        "sequence": len(state["events"]) + 1,
        "previous_hash": state["events"][-1]["event_hash"] if state["events"] else None,
        "uid": uid,
        "stage": stage,
        "kind": kind,
        "prior_status": case["status"],
        "prior_stage": case["next_stage"],
        "next_status": next_status,
        "used_budget": used,
        "result": result,
        "result_digest": _hash(result) if result else None,
        "reason": reason,
    }
    event["event_hash"] = _event_hash(event)
    state["events"].append(event)
    state["used_budget"] = used
    if kind == "BLOCKED":
        case.update(status="BLOCKED", blocked_reason=reason)
    else:
        case["results"][stage] = result
        if kind == "FAILED":
            case.update(status="FAILED", next_stage=None, blocked_reason=None, failed_stage=stage)
        else:
            next_stage = STAGES[STAGES.index(stage) + 1] if stage != STAGES[-1] else None
            case.update(
                status="VERIFIED" if next_stage is None else "PENDING",
                next_stage=next_stage,
                blocked_reason=None,
            )


def _status(state: dict[str, Any], paused: bool) -> str:
    values = {case["status"] for case in state["cases"].values()}
    if values == {"VERIFIED"}:
        return "VERIFIED"
    if values <= {"VERIFIED", "FAILED", "BLOCKED"}:
        return "BLOCKED" if "BLOCKED" in values else "FAILED"
    if state["used_budget"] >= state["total_budget"]:
        return "BUDGET_EXHAUSTED"
    return "PAUSED_STEP_LIMIT" if paused else "IN_PROGRESS"


def run_loop(
    state_path: Path,
    identity: str,
    case_ids: list[str],
    perform: Callable[[str, str, dict[str, Any]], dict[str, Any]],
    *,
    step_limit: int | None = None,
    total_budget: int = 21,
    ready: Callable[[str, str], str | None] | None = None,
) -> dict[str, Any]:
    """Run deterministic, read-only review callbacks. Persist every completed transition."""
    _valid_inputs(identity, case_ids, total_budget, step_limit)
    _need(callable(perform) and (ready is None or callable(ready)), "invalid callback")
    lock_path = state_path.with_name(state_path.name + ".lock")
    lock_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with lock_path.open("a+", encoding="utf8") as lock:
        os.chmod(lock_path, 0o600)
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        state = (
            verify_state(state_path, identity, case_ids, total_budget)
            if state_path.exists()
            else _fresh(identity, case_ids, total_budget)
        )
        steps = 0
        while state["used_budget"] < total_budget and (step_limit is None or steps < step_limit):
            moved = False
            for uid in case_ids:
                case = state["cases"][uid]
                if case["status"] in {"VERIFIED", "FAILED"}:
                    continue
                stage = case["next_stage"]
                missing = ready(stage, uid) if ready else None
                if missing is not None:
                    _need(isinstance(missing, str) and missing, "invalid ready result")
                    if case["status"] == "BLOCKED" and case["blocked_reason"] == missing:
                        continue
                    _append(state, uid, stage, "BLOCKED", reason=missing)
                else:
                    prior = {
                        "status": case["status"],
                        "next_stage": stage,
                        "used_budget": state["used_budget"],
                        "results": copy.deepcopy(case["results"]),
                    }
                    result = perform(stage, uid, prior)
                    _need(
                        isinstance(result, dict) and type(result.get("ok")) is bool, "invalid perform result"
                    )
                    _append(state, uid, stage, "SUCCEEDED" if result["ok"] else "FAILED", result=result)
                    steps += 1
                moved = True
                state["status"] = _status(state, False)
                _save(state_path, state)
                if state["used_budget"] >= total_budget or (step_limit is not None and steps >= step_limit):
                    break
            if not moved:
                break
        status = _status(state, step_limit is not None and steps >= step_limit)
        if status != state.get("status"):
            state["status"] = status
            _save(state_path, state)
        return state
