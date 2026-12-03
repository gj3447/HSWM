#!/usr/bin/env bash
# Managed-only public VeriSci hydration and bounded CPU replay. No model API call.
set -euo pipefail

: "${STORAGE_ARTIFACT_DIR:?run under proxmox-scratch}"
work="$STORAGE_ARTIFACT_DIR/verisci-dev"
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$work"
# Read a stable copy throughout the run even if the shared checkout changes.
snapshot="$work/prepare-verisci.sh"
if [[ "$0" != "$snapshot" ]]; then
  install -m 0500 "$0" "$snapshot"
  exec bash "$snapshot"
fi
prepared=${VERISCI_PREPARED_ROOT:-$work}
code=${VERISCI_CODE_ROOT:-.hswm-local/open-comparison-20261203/verisci-code-68b98a56}
if ! test -d "$code/.git"; then
  code="$work/scifact-code"
  git init --quiet "$code"
  git -c "safe.directory=$code" -C "$code" fetch --quiet --depth=1 https://github.com/allenai/scifact.git 68b98a56d93e0f9da0d2aab4e6c3294699a0f72e
  git -c "safe.directory=$code" -C "$code" checkout --quiet --detach FETCH_HEAD
fi
git show eaa357e:_research/completion_evidence_learning_v1/open-comparison-protocol-20261203.md > "$work/protocol.md"
python=$(uv python find 3.11)
hydrate_runtime() {
mkdir -p "$work/models"
wheelhouse="$work/wheelhouse"
mkdir -p "$wheelhouse"
# Download one complete official wheel per distribution. Keep dependency versions in its metadata.

fetch_models() {
for name in rationale_scibert_scifact label_scibert_fever_scifact; do
  archive="$work/models/$name.tar.gz"
  url="https://scifact.s3-us-west-2.amazonaws.com/release/latest/models/$name.tar.gz"
  if [[ "$name" == rationale_scibert_scifact ]]; then
    url="$url?versionId=bCrefWsdkkH7TOKIifeXxGggPvzrrYPB"
    bytes=408530091
    archive_sha=7a69a41bd7a708601818cb0f9971ca7c3af61a60751bd71cf47ab07bc3858969
  else
    url="$url?versionId=aHeSo5TuFIPE3Qv.lVUFGI7Kvg_ts1ov"
    bytes=408530142
    archive_sha=6a9289cf2dd2c1532746717244242b470a7686c4a943fcf7b5f81cb6b531b60f
  fi
  curl --silent --show-error --fail --location --retry 1 --max-time 600 --max-filesize "$bytes" "$url" --output "$archive"
  test "$(wc -c < "$archive")" -eq "$bytes"
  actual_sha=$(sha256sum "$archive")
  test "${actual_sha%% *}" = "$archive_sha"
  python3 - "$archive" "$work/models/$name" <<'PY'
import os, sys, tarfile
from pathlib import Path
archive, destination = map(Path, sys.argv[1:])
with tarfile.open(archive, "r:gz") as tar:
    members = tar.getmembers()
    unsafe = any(member.issym() or member.islnk() or member.name.startswith("/")
                 or ".." in Path(member.name).parts for member in members)
    total = sum(member.size for member in members if member.isfile())
    if not members or unsafe or total <= 0 or total > 3 * 1024**3:
        raise SystemExit("unsafe or oversized archive")
    destination.mkdir(mode=0o700)
    for member in members:
        if not member.isfile():
            continue
        target = (destination / member.name).resolve()
        if destination.resolve() not in target.parents:
            raise SystemExit("archive path escape")
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with target.open("xb") as out:
            source = tar.extractfile(member)
            while block := source.read(1024 * 1024):
                out.write(block)
        os.chmod(target, 0o600)
PY
  sha256sum "$archive" > "$archive.sha256"
done
}

fetch_models &
fetch_pid=$!
trap 'kill "$fetch_pid" 2>/dev/null || true; wait "$fetch_pid" 2>/dev/null || true' EXIT
"$python" -m pip --isolated --disable-pip-version-check download --no-cache-dir --only-binary=:all: \
  --index-url https://pypi.org/simple --dest "$wheelhouse" --require-hashes -r _research/completion_evidence_learning_v1/verisci-cpu-cp311-requirements.txt
"$python" _research/completion_evidence_learning_v1/verisci_wheel_runtime.py --wheel-dir "$wheelhouse" --site "$work/site"
wait "$fetch_pid"
trap - EXIT
}

if [[ -z ${VERISCI_PREPARED_ROOT:-} ]]; then
  hydrate_runtime
fi
PYTHONPATH="$prepared/site" "$python" -s _research/completion_evidence_learning_v1/compare_verisci_dev.py \
  --scifact-root .hswm-local/judgment-scifact-v1 \
  --cohort _research/completion_evidence_learning_v1/refutation-reach-cohort-20261202.json \
  --rationale-model "$prepared/models/rationale_scibert_scifact/rationale_scibert_scifact" \
  --label-model "$prepared/models/label_scibert_fever_scifact/label_scibert_fever_scifact" \
  --official-code "$code" \
  --protocol "$work/protocol.md" \
  --output .hswm-local/open-comparison-20261203/verisci-dev.json
