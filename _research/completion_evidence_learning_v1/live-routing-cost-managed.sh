#!/usr/bin/env bash
# Invoke from HSWM using the existing hswm-native managed storage profile.
set -euo pipefail
: "${STORAGE_ARTIFACT_DIR:?managed artifact root required}"
study_code=_research/completion_evidence_learning_v1
study_artifacts="$(realpath "$STORAGE_ARTIFACT_DIR")"
study_root="$study_artifacts/live-cost"
data_root="$(realpath .hswm-local/judgment-scifact-v1)"
parent_root="$(realpath .hswm-local/judgment-quality-v2)"
umask 077
node --test "$study_code/live-routing-cost-audit.test.mjs" > "$study_artifacts/preflight-tests.txt"
node "$study_code/live-routing-cost-v2.mjs" prepare "$study_root" "$data_root" "$parent_root" | tee "$study_artifacts/prepare-result.json"
node "$study_code/live-routing-cost-v2.mjs" initialize "$study_root" | tee "$study_artifacts/initialize-result.json"
node "$study_code/live-routing-cost-v2.mjs" run "$study_root" > "$study_artifacts/row-progress.log"
node "$study_code/live-routing-cost-v2.mjs" check "$study_root" > "$study_artifacts/native-check.json"
node "$study_code/live-routing-cost-audit.mjs" "$study_root" --write > "$study_artifacts/audit-result.json"
