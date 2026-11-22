#!/usr/bin/env bash
# Usage: from HSWM, under the registered hswm-native managed storage profile:
# bash routing-cost-resume-managed.sh ORIGINAL_MANAGED_ARTIFACTS/live-cost
set -euo pipefail
umask 077
: "${STORAGE_ARTIFACT_DIR:?use the managed profile}"
[[ $# == 1 ]] || { echo 'requires original live-cost directory' >&2; exit 2; }
code=_research/completion_evidence_learning_v1
a="$(realpath "$STORAGE_ARTIFACT_DIR")"
export HSWM_CONTINUATION_PARENT="$(realpath "$1")"
test -f "$HSWM_CONTINUATION_PARENT/plan.json"
test ! -e "$a/live-cost" && test ! -e "$a/resume" || { echo 'new managed artifact required'; exit 2; }
python3 "$code/routing-cost-meter.py" sample "$a/board-samples.json" --seconds 3300 --ready-file "$a/meter.ready" > "$a/meter.stdout.txt" 2> "$a/meter.stderr.txt" &
board_pid=$!
stop_sensors() {
  if kill -0 "$board_pid" 2>/dev/null; then kill -TERM "$board_pid" 2>/dev/null || true; fi
  wait "$board_pid" || true
  if [[ -n "${counter_pid:-}" ]]; then
    if kill -0 "$counter_pid" 2>/dev/null; then kill -TERM "$counter_pid" 2>/dev/null || true; fi
    wait "$counter_pid" || true
  fi
}
trap stop_sensors EXIT
for _ in $(seq 1 30); do
  if [[ -f "$a/meter.ready" ]] || ! kill -0 "$board_pid" 2>/dev/null; then break; fi
  sleep 1
done
if timeout 20s ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=6 -o ConnectionAttempts=1 dgx 'python3 -' < "$code/routing-cost-nvml-probe.py" > "$a/nvml-before.json" && python3 -c 'import sys,json;d=json.load(open(sys.argv[1]));sys.exit(d.get("device_counter_status")!=0)' "$a/nvml-before.json"; then
  timeout 22s python3 "$code/routing-cost-clock-probe.py" "$a/client-provider-clock-first.json" || true
  python3 "$code/routing-cost-nvml-client.py" "$a/nvml-before.json" "$a" > "$a/nvml.stdout.txt" 2> "$a/nvml.stderr.txt" &
  counter_pid=$!
fi
python3 "$code/routing-cost-stage-clock.py"
