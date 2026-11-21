#!/usr/bin/env python3
"""Read-only meter for the qwen3-4b-real routing-cost study.

This records what this client can actually observe around a managed run.  It
does not start inference, change DGX state, read credentials, or infer energy
from tokens.  The DGX observation uses the already-approved ``omc-dgx once``
CLI.  It reports whole-device GPU watts, which may include other work.  The companion NVML reader also obtains the device cumulative mJ counter;
this observer does not infer per-workload, wall-outlet or billing values.

Usage:
  python3 routing-cost-meter.py snapshot NEW_FILE
  python3 routing-cost-meter.py diff BEFORE_FILE AFTER_FILE
  python3 routing-cost-meter.py self-test
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
import re
import shlex
import signal
import subprocess
import sys
import time
from datetime import datetime, timezone
from hashlib import sha256
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


BASE_URL = "http://127.0.0.1:18801"
MODEL = "qwen3-4b-real"
SERVICE = "omc:service:dgx-receiver"
MAX_BYTES = 1_048_576
METRIC_NAMES = {
    "vllm:prompt_tokens_total",
    "vllm:generation_tokens_total",
    "vllm:request_success_total",
    "vllm:num_requests_running",
    "vllm:num_requests_waiting",
    "vllm:kv_cache_usage_perc",
}
RAPL_PATHS = (
    Path("/sys/class/powercap/intel-rapl:0/energy_uj"),
    Path("/sys/class/powercap/intel-rapl:0:0/energy_uj"),
)


def die(message: str) -> "None":
    raise ValueError(message)


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def canonical(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def checked_base(value: str) -> str:
    parsed = urlsplit(value)
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.port != 18801 or parsed.path not in ("", "/"):
        die("base URL must be the registered loopback http://127.0.0.1:18801")
    return BASE_URL


def http_text(url: str) -> str:
    request = Request(url, method="GET", headers={"Accept": "text/plain"})
    with urlopen(request, timeout=10) as response:  # nosec: endpoint is checked loopback
        if response.status != 200:
            die(f"metrics endpoint returned HTTP {response.status}")
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        die("metrics response exceeds bounded read")
    return data.decode("utf-8", "strict")


def labels(text: str) -> dict[str, str]:
    if not text:
        return {}
    pairs = re.findall(r'([A-Za-z_][A-Za-z0-9_]*)="((?:\\.|[^"\\])*)"', text)
    return {key: bytes(value, "utf-8").decode("unicode_escape") for key, value in pairs}


def parse_metrics(raw: str) -> dict[str, object]:
    counters: dict[str, float] = {}
    finish_reasons: dict[str, float] = {}
    gauges: dict[str, float] = {}
    pattern = re.compile(r"^([A-Za-z_:][A-Za-z0-9_:]*)(?:\{([^}]*)\})?\s+([-+0-9.eE]+)$")
    for line in raw.splitlines():
        match = pattern.match(line)
        if not match:
            continue
        name, label_text, value_text = match.groups()
        if name not in METRIC_NAMES:
            continue
        parsed_labels = labels(label_text or "")
        if parsed_labels.get("model_name") != MODEL:
            continue
        value = float(value_text)
        if not math.isfinite(value):
            die(f"non-finite metric {name}")
        if name == "vllm:request_success_total":
            finish_reasons[parsed_labels.get("finished_reason", "UNSPECIFIED")] = value
        elif name in {"vllm:num_requests_running", "vllm:num_requests_waiting", "vllm:kv_cache_usage_perc"}:
            gauges[name] = value
        else:
            counters[name] = value
    if "vllm:prompt_tokens_total" not in counters or "vllm:generation_tokens_total" not in counters:
        die("registered model token counters absent from metrics")
    return {"counters": counters, "gauges": gauges, "finished_requests_by_reason": finish_reasons}


def dgx_observation() -> dict[str, object]:
    result = subprocess.run(["omc-dgx", "once", "--json"], capture_output=True, text=True, timeout=20, check=False)
    if result.returncode != 0:
        die("owner-approved DGX observation command failed")
    body = json.loads(result.stdout)
    if body.get("schema") != "omc-runtime-observation/1" or body.get("host_uid") != "host:dgx":
        die("unexpected DGX observation identity")
    service = next((item for item in body.get("services", []) if item.get("uid") == SERVICE), None)
    if not isinstance(service, dict):
        die("DGX observation lacks registered receiver service")
    aliases = {alias for model in service.get("models", []) for alias in model.get("aliases", [])}
    if MODEL not in aliases or len(body.get("gpus", [])) != 1:
        die("DGX receiver does not declare qwen3-4b-real")
    gpu = body["gpus"][0]
    if not isinstance(gpu, dict) or not isinstance(gpu.get("uuid"), str) or not gpu["uuid"]:
        die("DGX observation lacks one identified GPU")
    return {
        "observed_at": body.get("observed_at"),
        "registration_sha256": body.get("registration_sha256"),
        "gpu": {key: gpu.get(key) for key in ("uuid", "name", "power_w", "utilization_percent", "temperature_c")},
        "receiver": {
            "container_id": service.get("container_id"),
            "container_started_at": service.get("container_started_at"),
            "state": service.get("state"),
            "metrics": service.get("metrics"),
        },
    }


def local_rapl() -> dict[str, object]:
    results = []
    for path in RAPL_PATHS:
        try:
            value = int(path.read_text("utf-8").strip())
            results.append({"path": str(path), "energy_uj": value, "status": "READABLE_HOST_CPU_DOMAIN_NOT_DGX_GPU"})
        except PermissionError:
            results.append({"path": str(path), "energy_uj": None, "status": "UNAVAILABLE_PERMISSION_DENIED"})
        except FileNotFoundError:
            results.append({"path": str(path), "energy_uj": None, "status": "UNAVAILABLE_NOT_EXPOSED"})
    return {"domains": results, "attribution": "LOCAL_CONTAINER_CPU_ONLY; never used as a DGX GPU workload-energy substitute"}


def snapshot(base_url: str) -> dict[str, object]:
    base = checked_base(base_url)
    metrics = parse_metrics(http_text(base + "/metrics"))
    dgx = dgx_observation()
    return {
        "schema": "hswm-routing-cost-meter/v1",
        "observed_at": now(),
        "base_url": base + "/v1",
        "model": MODEL,
        "server_metrics": metrics,
        "dgx": dgx,
        "local_rapl": local_rapl(),
        "energy": {
            "gpu_device_power_w": dgx["gpu"]["power_w"],
            "gpu_workload_energy_j": None,
            "gpu_workload_energy_status": "UNAVAILABLE_SHARED_DGX_DEVICE_POWER_HAS_NO_WORKLOAD_COUNTER",
            "electricity_cost": None,
            "electricity_cost_status": "UNAVAILABLE_NO_TARIFF_OR_BILLING_METER_IN_APPROVED_SCOPE",
        },
        "scope": "READ_ONLY_REGISTERED_LOOPBACK_METRICS_AND_OWNER_APPROVED_DGX_OBSERVATION",
        "limitations": [
            "DGX GPU watts cover the whole device and may include other running services.",
            "vLLM cumulative counters cover the receiver service since startup and may include other requests.",
            "A before/after counter delta is attributable to a routing run only when no other receiver requests occur in that interval.",
        ],
    }


def load_snapshot(path: str) -> dict[str, object]:
    data = json.loads(Path(path).read_text("utf-8"))
    if data.get("schema") != "hswm-routing-cost-meter/v1" or data.get("model") != MODEL:
        die("unsupported meter snapshot")
    return data


def delta(before: dict[str, object], after: dict[str, object]) -> dict[str, object]:
    first = before["server_metrics"]["counters"]
    second = after["server_metrics"]["counters"]
    changes = {key: second.get(key, 0) - first.get(key, 0) for key in sorted(set(first) | set(second))}
    if any(value < 0 for value in changes.values()):
        die("server counter reset or invalid negative delta")
    return {
        "schema": "hswm-routing-cost-meter-delta/v1",
        "before_observed_at": before["observed_at"],
        "after_observed_at": after["observed_at"],
        "model": MODEL,
        "server_counter_delta": changes,
        "gpu_device_power_w_before": before["energy"]["gpu_device_power_w"],
        "gpu_device_power_w_after": after["energy"]["gpu_device_power_w"],
        "gpu_workload_energy_j": None,
        "electricity_cost": None,
        "attribution": "SERVER_COUNTERS_ONLY; valid run attribution requires an interval with no other receiver requests",
    }


def gpu_identity(observation: dict[str, object]) -> tuple[str, str]:
    gpu = observation["dgx"]["gpu"]
    receiver = observation["dgx"]["receiver"]
    if receiver.get("state") != "READY":
        die("DGX receiver is not ready")
    return gpu["uuid"], receiver["container_id"]


def parse_gpu_line(line: str, expected_uuid: str) -> tuple[str, float, float]:
    fields = [field.strip() for field in line.split(",")]
    if len(fields) != 4:
        die("malformed DGX nvidia-smi sample")
    _, uuid, power, utilisation = fields
    if uuid != expected_uuid:
        die("DGX sample GPU identity drifted")
    try:
        watts, utilisation_value = float(power), float(utilisation)
    except ValueError as error:
        raise ValueError("DGX power or utilisation unavailable") from error
    if not math.isfinite(watts) or watts < 0 or not math.isfinite(utilisation_value) or utilisation_value < 0:
        die("invalid DGX power or utilisation sample")
    return uuid, watts, utilisation_value


def remote_sampler(seconds: int) -> list[str]:
    remote = [
        "timeout", "--signal=TERM", str(seconds), "stdbuf", "-oL", "nvidia-smi",
        "--query-gpu=timestamp,uuid,power.draw,utilization.gpu", "--format=csv,noheader,nounits", "-l", "1",
    ]
    return [
        "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "ConnectionAttempts=1",
        "-o", "StrictHostKeyChecking=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2",
        "dgx", shlex.join(remote),
    ]


def integrate(samples: list[dict[str, object]]) -> dict[str, object]:
    if len(samples) < 2:
        return {"status": "UNAVAILABLE_FEWER_THAN_TWO_SAMPLES", "estimated_board_energy_j": None}
    gaps = [samples[index]["monotonic_s"] - samples[index - 1]["monotonic_s"] for index in range(1, len(samples))]
    if any(gap <= 0 or gap > 3.0 for gap in gaps):
        return {"status": "UNAVAILABLE_SAMPLING_GAP", "estimated_board_energy_j": None, "maximum_gap_s": max(gaps)}
    energy = sum((samples[index - 1]["power_w"] + samples[index]["power_w"]) * gap / 2
                 for index, gap in enumerate(gaps, 1))
    return {
        "status": "OBSERVED_WHOLE_DGX_GPU_BOARD_INTERVAL",
        "estimated_board_energy_j": energy,
        "integrated_interval_s": sum(gaps),
        "maximum_gap_s": max(gaps),
        "method": "trapezoidal integration of one-second NVIDIA board-power samples",
        "attribution": "WHOLE_DGX_GPU_DEVICE_ONLY; not exclusive to qwen3-4b-real or this routing workload",
    }


def sample(output: str, seconds: int, base_url: str, ready_file: str | None = None) -> None:
    if not 5 <= seconds <= 7200:
        die("sampling seconds must be between 5 and 7200")
    target = Path(output).resolve()
    if target.exists():
        die("sample target exists")
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    before = snapshot(base_url)
    expected_uuid, receiver_container = gpu_identity(before)
    process = subprocess.Popen(remote_sampler(seconds), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
    if ready_file is not None:
        ready = Path(ready_file).resolve()
        if ready.exists():
            process.terminate()
            process.communicate(timeout=20)
            die("meter ready-file target exists")
        ready.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with ready.open("x", encoding="utf-8") as handle:
            handle.write(json.dumps({"status": "SAMPLING", "observed_at": now(), "output": str(target)}) + "\n")
    samples: list[dict[str, object]] = []
    stopping = False

    def stop(_signum: int, _frame: object) -> None:
        nonlocal stopping
        stopping = True
        process.terminate()

    old_term, old_int = signal.signal(signal.SIGTERM, stop), signal.signal(signal.SIGINT, stop)
    try:
        assert process.stdout is not None
        for line in process.stdout:
            if stopping:
                break
            uuid, watts, utilisation = parse_gpu_line(line.strip(), expected_uuid)
            samples.append({"observed_at": now(), "monotonic_s": time.monotonic(), "power_w": watts,
                            "utilization_percent": utilisation, "gpu_uuid": uuid})
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            _, stderr = process.communicate(timeout=seconds + 20)
        except subprocess.TimeoutExpired:
            process.kill()
            _, stderr = process.communicate(timeout=20)
            die("DGX sampler did not end within its bounded duration")
        signal.signal(signal.SIGTERM, old_term)
        signal.signal(signal.SIGINT, old_int)
    after = snapshot(base_url)
    _, after_container = gpu_identity(after)
    if after_container != receiver_container:
        die("DGX receiver container changed during sampling")
    result = {
        "schema": "hswm-routing-cost-meter-timeseries/v1", "requested_seconds": seconds,
        "base_url": checked_base(base_url) + "/v1", "model": MODEL, "receiver_container_id": receiver_container,
        "before": before, "after": after, "samples": samples, "board_energy": integrate(samples),
        "billing": {"cost": None, "status": "UNAVAILABLE_NO_TARIFF_OR_BILLING_METER_IN_APPROVED_SCOPE"},
        "remote_sampler_exit_code": process.returncode, "remote_sampler_stderr_sha256": sha256(stderr.encode()).hexdigest(),
        "scope": "ONE_BOUNDED_READ_ONLY_DGX_NVIDIA_SMI_STREAM_THROUGH_EXISTING_DGX_ALIAS",
    }
    encoded = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    with target.open("x", encoding="utf-8") as handle:
        handle.write(encoded)
    print(json.dumps({"status": "OBSERVED", "sha256": sha256(target.read_bytes()).hexdigest(), "samples": len(samples),
                      "board_energy_status": result["board_energy"]["status"], "output": str(target)}))


def self_test() -> None:
    sample = '\n'.join([
        'vllm:prompt_tokens_total{engine="0",model_name="qwen3-4b-real"} 12',
        'vllm:generation_tokens_total{engine="0",model_name="qwen3-4b-real"} 7',
        'vllm:request_success_total{engine="0",model_name="qwen3-4b-real",finished_reason="stop"} 2',
        'vllm:prompt_tokens_total{engine="0",model_name="other"} 99',
    ])
    parsed = parse_metrics(sample)
    assert parsed["counters"]["vllm:prompt_tokens_total"] == 12
    assert parsed["finished_requests_by_reason"]["stop"] == 2
    print(json.dumps({"status": "PASS", "contract": "hswm-routing-cost-meter/v1"}))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    capture = sub.add_parser("snapshot")
    capture.add_argument("output")
    capture.add_argument("--base-url", default=BASE_URL)
    compare = sub.add_parser("diff")
    compare.add_argument("before")
    compare.add_argument("after")
    series = sub.add_parser("sample")
    series.add_argument("output")
    series.add_argument("--seconds", type=int, required=True)
    series.add_argument("--base-url", default=BASE_URL)
    series.add_argument("--ready-file")
    sub.add_parser("self-test")
    args = parser.parse_args()
    if args.command == "self-test":
        self_test()
        return
    if args.command == "diff":
        print(json.dumps(delta(load_snapshot(args.before), load_snapshot(args.after)), ensure_ascii=False, indent=2))
        return
    if args.command == "sample":
        sample(args.output, args.seconds, args.base_url, args.ready_file)
        return
    output = Path(args.output).resolve()
    if output.exists():
        die("snapshot target exists")
    output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    data = snapshot(args.base_url)
    with output.open("x", encoding="utf-8") as handle:
        handle.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"status": "OBSERVED", "sha256": sha256(output.read_bytes()).hexdigest(), "output": str(output)}))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.TimeoutExpired, json.JSONDecodeError) as error:
        print(json.dumps({"status": "UNAVAILABLE", "error_type": type(error).__name__, "detail": str(error)}), file=sys.stderr)
        raise SystemExit(2)
