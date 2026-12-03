"""Grade the fixed 61 public development pairs from a sealed, label-only Gemma run."""

import argparse
import hashlib
import json
import re
from pathlib import Path

from compare_2026_author_predictions import joint_counts, native_labels
from compare_gemma4_dev import BUDGET, ENGINE, GRAMMAR, MODEL_REV, MODEL_SHA, SYSTEM, encode
from grade_open_comparison import LABELS, cohort_data, paired, ratio, reference_score, require


def macro(ids, predictions, cases):
    classes = {}
    for label in LABELS:
        true_positive = sum(predictions[i] == cases[i]["gold"] == label for i in ids)
        predicted = sum(predictions[i] == label for i in ids)
        actual = sum(cases[i]["gold"] == label for i in ids)
        classes[label] = {
            "precision": ratio(true_positive, predicted),
            "recall": ratio(true_positive, actual),
            "f1": ratio(2 * true_positive, actual + predicted) or 0.0,
        }
    return {"perClass": classes, "macroF1": sum(c["f1"] for c in classes.values()) / len(LABELS)}


def verify_output(artifact, cases):
    require(artifact["contract"] == "hswm-gemma4-dev61/v1" and artifact["goldJoined"] is False, "invalid artifact")
    cfg = artifact["configuration"]
    expected = {
        "modelRevision": MODEL_REV, "modelSha256": MODEL_SHA, "engineRelease": ENGINE,
        "model": "google/gemma-4-E4B-it-qat-q4_0-gguf", "grammar": GRAMMAR, "temperature": 0,
        "seed": 20261203, "contextLimit": 4096, "maxOutputTokens": BUDGET,
        "systemSha256": hashlib.sha256(SYSTEM.encode()).hexdigest(),
        "implementationSha256": hashlib.sha256(Path(__file__).with_name("compare_gemma4_dev.py").read_bytes()).hexdigest(),
    }
    require(cfg == expected, "model or protocol mismatch")
    run_id = hashlib.sha256(encode(cfg)).hexdigest()
    require(run_id == artifact["runId"], "run identifier mismatch")
    rows = artifact["rows"]
    dev = {uid for uid, case in cases.items() if case["split"] == "dev"}
    require(len(rows) == len(dev) == 61 and {r["uid"] for r in rows} == dev, "duplicate or missing dev pair")
    predictions = {}
    for row in rows:
        uid = row["uid"]
        require(row["runId"] == run_id, "mixed run identifiers")
        require(all(row[k] == cases[uid][k] for k in ("sourceSha256", "questionSha256", "premiseSha256")), "input digest")
        label = row["prediction"]
        require(label in (*LABELS, "HOLD"), "invalid label")
        require((label in LABELS) == (row["status"] == "SCORED"), "inconsistent output status")
        require(re.fullmatch(r"[0-9a-f]{64}", row["formattedPromptSha256"]), "missing prompt digest")
        require(row["promptTokens"] > 0, "missing prompt tokens")
        if row["status"] == "SCORED":
            require(row["promptTokens"] + BUDGET <= cfg["contextLimit"], "unexpected truncation")
        predictions[uid] = label
    return predictions


def grade(hydrated, decisions, artifact):
    cases = cohort_data(hydrated)
    hswm = native_labels(cases, decisions)
    gemma = verify_output(artifact, cases)
    ids = sorted(gemma)
    return {
        "contract": "hswm-recent-open-dev-grading/v1",
        "scope": "official SciFact dev, previously inspected, label-only",
        "configuration": artifact["configuration"],
        "gemma": reference_score(ids, gemma, cases), "gemmaMacro": macro(ids, gemma, cases),
        "hswm": reference_score(ids, hswm, cases), "hswmMacro": macro(ids, hswm, cases),
        "hswmVsGemma": paired(ids, hswm, gemma, cases),
        "jointCounts": joint_counts(ids, hswm, gemma, cases),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("hydrated", "operators", "artifact"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    result = grade(args.hydrated, args.operators, json.loads(args.artifact.read_bytes()))
    print(json.dumps(result, sort_keys=True, indent=2))
