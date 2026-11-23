#!/usr/bin/env python3
"""Run the frozen live-routing-cost stages and record process-local timings.

Requires the same managed ``STORAGE_ARTIFACT_DIR`` as the existing shell wrapper.
It records wall time and this client process's child CPU/resource totals. It does
not measure provider power, provider billing, host-wide utilization, or queue
wait time before this script begins.
"""

from __future__ import annotations

import json
import os
import resource
import subprocess
import sys
import time
from pathlib import Path


def utc_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def children_usage() -> dict[str, float | int]:
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return {
        "user_cpu_seconds": usage.ru_utime,
        "system_cpu_seconds": usage.ru_stime,
        "max_rss_kib": usage.ru_maxrss,
        "major_faults": usage.ru_majflt,
        "minor_faults": usage.ru_minflt,
        "in_blocks": usage.ru_inblock,
        "out_blocks": usage.ru_oublock,
    }


def child_stage(argv, cwd, stdout, stderr, env):
    """Linux wait4 returns resource use (including high-water RSS) for this child."""
    with stdout.open("xb") as out, stderr.open("xb") as err:
        with subprocess.Popen(argv, cwd=cwd, stdout=out, stderr=err, env=env) as child:
            _, status, usage = os.wait4(child.pid, 0)
            child.returncode = os.waitstatus_to_exitcode(status)
            return child.returncode, {
                "user_cpu_seconds": usage.ru_utime, "system_cpu_seconds": usage.ru_stime,
                "max_rss_kib": usage.ru_maxrss, "minor_faults": usage.ru_minflt,
                "major_faults": usage.ru_majflt, "in_blocks": usage.ru_inblock,
                "out_blocks": usage.ru_oublock,
            }


def main() -> int:
    artifact = os.environ.get("STORAGE_ARTIFACT_DIR")
    if not artifact:
        raise SystemExit("STORAGE_ARTIFACT_DIR is required")
    root = Path.cwd()
    artifacts = Path(artifact).resolve()
    output = artifacts / "stage-clock.json"
    if output.exists() or (artifacts / "audit_test.stdout.txt").exists():
        raise SystemExit("stage-clock.json already exists")

    study = root / "_research/completion_evidence_learning_v1"
    live_root = artifacts / "live-cost"
    data_root = (root / ".hswm-local/judgment-scifact-v1").resolve()
    parent_root = (root / ".hswm-local/judgment-quality-v2").resolve()
    node = ["node"]
    stages = [
        ("audit_test", node + ["--test", str(study / "live-routing-cost-audit.test.mjs")]),
        ("prepare", node + [str(study / "live-routing-cost-v2.mjs"), "prepare", str(live_root), str(data_root), str(parent_root)]),
        ("initialize", node + [str(study / "live-routing-cost-v2.mjs"), "initialize", str(live_root)]),
        ("run", node + [str(study / "live-routing-cost-v2.mjs"), "run", str(live_root)]),
        ("native_check", node + [str(study / "live-routing-cost-v2.mjs"), "check", str(live_root)]),
        ("independent_audit", node + [str(study / "live-routing-cost-audit.mjs"), str(live_root), "--write"]),
    ]
    previous = os.environ.get("HSWM_CONTINUATION_PARENT")
    if previous:
        old = str(Path(previous).resolve())
        new = str(live_root)
        suffix = str(artifacts / "resume")
        joiner = str(study / "routing-cost-joined-audit.mjs")
        runner = str(study / "live-routing-resume.mjs")
        stages = [
            ("prepare", node + [joiner, "prepare", new, old]),
            ("recover", node + [joiner, "recover", new]),
            ("prepare_suffix", node + [runner, "prepare", suffix, new]),
            ("initialize", node + [runner, "initialize", suffix]),
            ("run", node + [runner, "run", suffix]),
            ("native_check", node + [runner, "check", suffix]),
            ("independent_audit", node + [joiner, "join", old, new, suffix, "--write"]),
        ]
    report: dict[str, object] = {
        "contract": "hswm-live-routing-stage-clock/v1",
        "scope": "CLIENT_PROCESS_STAGE_TIMING",
        "started_at": utc_now(),
        "cwd": str(root),
        "artifact_root": str(artifacts),
        "stages": [],
    }
    overall_start = time.monotonic()
    exit_code = 0
    for name, argv in stages:
        start_utc = utc_now()
        start = time.monotonic()
        before_ns = time.time_ns()
        (artifacts / (name + ".started")).write_text(str(before_ns))
        env = os.environ.copy()
        if name in {"initialize", "run"}:
            env["HSWM_TRANSPORT_CLOCK_OUTPUT"] = str(artifacts / (name + "-transport-clock.json"))
            argv = [argv[0], "--import", str(study / "routing-cost-transport-clock.mjs"), *argv[1:]]
        returncode, usage = child_stage(argv, root, artifacts / (name + ".stdout.txt"), artifacts / (name + ".stderr.txt"), env)
        after_ns = time.time_ns()
        entry = {
            "name": name,
            "started_at": start_utc,
            "finished_at": utc_now(),
            "monotonic_elapsed_ms": round((time.monotonic() - start) * 1000, 3),
            "started_unix_ns": before_ns, "finished_unix_ns": after_ns,
            "exit_code": returncode,
            "child_resource_usage": usage,
            "stdout_path": f"{name}.stdout.txt",
            "stderr_path": f"{name}.stderr.txt",
        }
        report["stages"].append(entry)
        tmp = output.with_suffix(".tmp")
        tmp.write_text(json.dumps(report, indent=2) + "\n")
        tmp.replace(output)
        if returncode:
            exit_code = returncode
            break
    report["finished_at"] = utc_now()
    report["monotonic_elapsed_ms"] = round((time.monotonic() - overall_start) * 1000, 3)
    report["child_resource_total"] = children_usage()
    report["exit_code"] = exit_code
    output.write_text(json.dumps(report, indent=2) + "\n")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
