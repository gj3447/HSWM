#!/usr/bin/env bash
# Reproduce the frozen Google QAT text-only comparison under a bounded local job.
set -euo pipefail
: "${STORAGE_ARTIFACT_DIR:?Run in managed bulk storage}"
work="$STORAGE_ARTIFACT_DIR"
d=_research/completion_evidence_learning_v1
dest=.hswm-local/scifact-archive-20261203/gemma4-dev.json
snapshot="$work/run-gemma.sh"
if [[ "$0" != "$snapshot" ]]; then
    install -m 0500 "$0" "$snapshot"
    exec bash "$snapshot"
fi

prepared=${GEMMA_PREPARED_ROOT:-$work}
model="$prepared/gemma.gguf"
archive="$prepared/llama.tar.gz"
if [[ -z ${GEMMA_PREPARED_ROOT:-} ]]; then
    curl --fail --silent --show-error --location --max-filesize 5154941280 \
        https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf/resolve/4b4a2c1d584be7264f87aac328a1bc739ce81b6c/gemma-4-E4B_q4_0-it.gguf -o "$model"
    curl --fail --silent --show-error --location --max-filesize 23748482 \
        https://github.com/ggml-org/llama.cpp/releases/download/b12939/llama-b12939-bin-ubuntu-x64.tar.gz -o "$archive"
fi
test "$(wc -c < "$model")" -eq 5154941280
echo "eebe8be35ecdb31d4c34ee1c80bcc3e8b197c5373874a37818e170d60679cdd6  $archive" | sha256sum -c -
mkdir -p "$work/bin"
tar --no-same-owner -xzf "$archive" -C "$work/bin"
server="$work/bin/llama-b12939/llama-server"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
"$server" --model "$model" --ctx-size 4096 --parallel 1 --threads 2 --threads-batch 2 --n-gpu-layers 0 \
    --host 127.0.0.1 --port "$port" >"$work/server.log" 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true' EXIT
ready=0
for i in $(seq 1 150); do
    kill -0 "$server_pid" || { tail -8 "$work/server.log"; exit 1; }
    if curl --noproxy '*' -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then ready=1; break; fi
    sleep 2
done
test "$ready" -eq 1
PYTHONDONTWRITEBYTECODE=1 python3 "$d/compare_gemma4_dev.py" .hswm-local/judgment-scifact-v1 --url "http://127.0.0.1:$port" --model "$model" --out "$dest"
