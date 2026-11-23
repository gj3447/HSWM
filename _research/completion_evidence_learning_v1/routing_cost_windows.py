"""Shared client UTC windows used to project routing power and counter evidence."""

from datetime import datetime
import json
from pathlib import Path


def seconds(value: str) -> float:
    if not isinstance(value, str):
        raise ValueError("UTC boundary must be a timestamp string")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("UTC boundary lacks a timezone")
    return parsed.timestamp()


def boundary(clock, name: str) -> float:
    flat = clock.get(f"absolute_{name}_utc")
    nested = clock.get(f"absolute_{name}")
    legacy = nested.get("utc") if isinstance(nested, dict) else None
    available = [seconds(value) for value in (flat, legacy) if value is not None]
    if not available:
        raise ValueError(f"Transport window lacks its {name} UTC boundary")
    if len(available) == 2 and available[0] != available[1]:
        raise ValueError(f"Transport window has conflicting {name} UTC boundaries")
    return available[0]


def segment_groups(artifact: Path, segment: Path) -> dict[str, list[tuple[float, float]]]:
    trace = json.loads(Path(segment).read_bytes())
    if trace.get("schema") != "hswm-routing-cost-segment-transport/v1":
        raise ValueError("Unsupported transport segment")
    if Path(trace["artifact_root"]).resolve() != artifact.resolve():
        raise ValueError("Transport segment belongs to a different artifact")
    stages = json.loads((artifact / "stage-clock.json").read_bytes())["stages"]
    runs = [stage for stage in stages if stage["name"] == "run"]
    if len(runs) != 1:
        raise ValueError("Transport segment requires one recorded run stage")
    run = runs[0]
    batch = run["started_unix_ns"] / 1e9, run["finished_unix_ns"] / 1e9
    if batch[0] >= batch[1]:
        raise ValueError("Run stage has invalid UTC bounds")
    groups = {"batch": [batch]}
    previous_end = batch[0]
    for operation in trace["operations"]:
        clock = operation["transport"]
        start, end = boundary(clock, "start"), boundary(clock, "end")
        if not (previous_end <= start < end <= batch[1]):
            raise ValueError("Transport windows overlap, are unordered, or lie outside the run stage")
        key = f"{operation['panel']}.{operation['arm']}"
        groups.setdefault(key, []).append((start, end))
        previous_end = end
    return groups
