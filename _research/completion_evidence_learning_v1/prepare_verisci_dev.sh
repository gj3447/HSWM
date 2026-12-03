#!/usr/bin/env bash
# Managed-only public VeriSci hydration and bounded CPU replay. No model API call.
set -euo pipefail

: "${STORAGE_ARTIFACT_DIR:?run under proxmox-scratch}"
work="$STORAGE_ARTIFACT_DIR/verisci-dev"
export UV_CACHE_DIR="$work/uv-cache"
mkdir -p "$work/models"
code="$work/scifact-code"
git init --quiet "$code"
git -C "$code" fetch --quiet --depth=1 https://github.com/allenai/scifact.git 68b98a56d93e0f9da0d2aab4e6c3294699a0f72e
git -C "$code" checkout --quiet --detach FETCH_HEAD
git show eaa357e:_research/completion_evidence_learning_v1/open-comparison-protocol-20261203.md > "$work/protocol.md"
uv venv "$work/venv" --python 3.11
uv pip install --python "$work/venv/bin/python" --index-url https://download.pytorch.org/whl/cpu torch==2.6.0
uv pip install --python "$work/venv/bin/python" transformers==4.48.3

for name in rationale_scibert_scifact label_scibert_fever_scifact; do
  archive="$work/models/$name.tar.gz"
  url="https://scifact.s3-us-west-2.amazonaws.com/release/latest/models/$name.tar.gz"
  if [[ "$name" == rationale_scibert_scifact ]]; then
    url="$url?versionId=bCrefWsdkkH7TOKIifeXxGggPvzrrYPB"
    bytes=408530091
  else
    url="$url?versionId=aHeSo5TuFIPE3Qv.lVUFGI7Kvg_ts1ov"
    bytes=408530142
  fi
  curl --silent --show-error --fail --location --retry 1 --max-time 600 --max-filesize "$bytes" "$url" --output "$archive"
  test "$(wc -c < "$archive")" -eq "$bytes"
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

"$work/venv/bin/python" _research/completion_evidence_learning_v1/compare_verisci_dev.py \
  --scifact-root .hswm-local/judgment-scifact-v1 \
  --cohort _research/completion_evidence_learning_v1/refutation-reach-cohort-20261202.json \
  --rationale-model "$work/models/rationale_scibert_scifact/rationale_scibert_scifact" \
  --label-model "$work/models/label_scibert_fever_scifact/label_scibert_fever_scifact" \
  --official-code "$code" \
  --protocol "$work/protocol.md" \
  --output .hswm-local/open-comparison-20261203/verisci-dev.json
