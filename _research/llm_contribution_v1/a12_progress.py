"""Replay A12 through a given ledger entry with the registered scorer. Run from the repo root."""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

import pool


def load_progress(first_attempts=None):
    module = Path(__file__).resolve().parent
    protocol_file = module / "protocol.a12.v1.json"
    protocol = json.loads(protocol_file.read_bytes())
    for filename in ("scaled_env.py", "pool.py"):
        if hashlib.sha256((module / filename).read_bytes()).hexdigest() != protocol["code"][filename]:
            raise ValueError(f"Registered scorer changed: {filename}")

    ledger_path = Path(protocol["main_run"]["ledger"])
    lines = ledger_path.read_bytes().splitlines(keepends=True)
    events = [json.loads(line) for line in lines]
    complete_statuses = {event["task"]: event["status"] for event in events}
    if len(complete_statuses) != len(events) or set(complete_statuses.values()) - {"OK", "ERROR"}:
        raise ValueError("Duplicate task or unknown call status")
    if first_attempts is not None and not 0 < first_attempts <= len(events):
        raise ValueError("Requested prefix is outside the recorded ledger")
    ledger = b"".join(lines[:first_attempts])
    statuses = {event["task"]: event["status"] for event in events[:first_attempts]}

    rows, missing = [], []
    raw_digest = hashlib.sha256()
    with TemporaryDirectory() as scratch:
        for seed in protocol["seeds"]:
            source = protocol["tasks"]["files"][str(seed)]
            content = Path(source["path"]).read_bytes()
            if hashlib.sha256(content).hexdigest() != source["sha256"]:
                raise ValueError(f"Registered task set changed: {seed}")
            data = json.loads(content)
            raw = ledger_path.parent / f"raw-seed{seed}"
            recorded = []
            for task in data["tasks"]:
                task_id = task["id"]
                path = raw / f"{task_id}.json"
                if task_id not in statuses:
                    missing.append(task_id)
                    continue
                raw_bytes = path.read_bytes()
                record = json.loads(raw_bytes)
                expected = (task_id, statuses[task_id], pool.se.prompt(task, "v2"))
                if (record["task"], record["status"], record["request"]) != expected:
                    raise ValueError(f"Task, status or prompt mismatch: {task_id}")
                raw_digest.update(hashlib.sha256(raw_bytes).digest())
                recorded.append(task)
            expected_files = {t["id"] for t in data["tasks"] if t["id"] in complete_statuses}
            if {p.stem for p in raw.glob("*.json")} != expected_files:
                raise ValueError(f"Raw record and ledger differ in seed {seed}")
            subset = Path(scratch) / f"{seed}.json"
            subset.write_text(json.dumps({**data, "tasks": recorded}))
            rows.extend(pool.score_rows(subset, raw, protocol["primary_budget"], version="v2"))
    known_ids = {r["id"] for r in rows} | set(missing)
    if ({r["id"] for r in rows} != set(statuses) or set(complete_statuses) - known_ids
            or len(known_ids) != protocol["main_run"]["calls"]):
        raise ValueError("Registered tasks and recorded attempts do not reconcile")
    contrasts = pool.contrasts(rows, protocol["seeds"])
    return {
        "mode": "INCOMPLETE_DESCRIPTIVE_REPLAY" if missing else "COMPLETE_PRIMARY_REPLAY",
        "attempts": len(rows), "status": dict(Counter(statuses.values())),
        "missing_by_seed": dict(Counter(task_id.split("-")[0] for task_id in missing)),
        "tasks_with_candidates": sum(r["llm_candidates"] > 0 for r in rows),
        "hybrid_picked_llm": sum(r["hybrid_picked_llm"] for r in rows),
        "audit_items": len(rows) * pool.se.AUDIT,
        "totals": {arm: sum(r[arm] for r in rows) for arm in pool.ARMS},
        "contrasts": {k: {key: value for key, value in result.items() if key != "pass"}
                      for k, result in contrasts.items()},
        "ledger_sha256": hashlib.sha256(ledger).hexdigest(),
        "ordered_raw_hashes_sha256": raw_digest.hexdigest(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--first-attempts", type=int, help="Replay exactly this prefix of the call ledger")
    print(json.dumps(load_progress(parser.parse_args().first_attempts), indent=2))
