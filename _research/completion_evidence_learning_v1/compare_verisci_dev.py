"""CPU-only, source-pinned VeriSci replay on the 61 SciFact-dev pairs in the fixed 243 cohort.

This is an overlap-conditioned diagnostic: both official specialist checkpoints
were trained with SciFact.  It makes no network request; all inputs and models
must already be hydrated locally.  Raw claims and abstracts never enter output.
"""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import os
import subprocess
from pathlib import Path
from typing import Any

from check_refutation_reach import rows as read_rows
from prepare_refutation_transfer import canonical_json, write_once

CODE_COMMIT = "68b98a56d93e0f9da0d2aab4e6c3294699a0f72e"
COHORT_SOURCE_LOCK = "091db2f3a780334d48090413d1860b23f8224af6b1191777fb28ad87cfca5a78"
MAX_MODEL_TREE_BYTES = 3 * 1024**3
MAX_FILE_BYTES = 2 * 1024**3
RATIONALE_URL = "https://scifact.s3-us-west-2.amazonaws.com/release/latest/models/rationale_scibert_scifact.tar.gz?versionId=bCrefWsdkkH7TOKIifeXxGggPvzrrYPB"
LABEL_URL = "https://scifact.s3-us-west-2.amazonaws.com/release/latest/models/label_scibert_fever_scifact.tar.gz?versionId=aHeSo5TuFIPE3Qv.lVUFGI7Kvg_ts1ov"


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def secure_model_tree(root: Path) -> dict[str, Any]:
    if not root.is_dir() or root.is_symlink():
        raise ValueError(f"model root must be a real directory: {root}")
    total, entries = 0, []
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"model symlink forbidden: {path}")
        if path.is_file():
            size = path.stat().st_size
            if size > MAX_FILE_BYTES:
                raise ValueError(f"model file exceeds bound: {path}")
            total += size
            with path.open("rb") as handle:
                file_sha = hashlib.file_digest(handle, "sha256").hexdigest()
            entries.append({"path": str(path.relative_to(root)), "sha256": file_sha, "bytes": size})
    if total == 0 or total > MAX_MODEL_TREE_BYTES:
        raise ValueError("model tree byte bound violated")
    required = {"config.json", "pytorch_model.bin"}
    actual = {entry["path"] for entry in entries}
    if not required <= actual:
        raise ValueError("official checkpoint missing config.json or pytorch_model.bin")
    return {"bytes": total, "treeSha256": sha256(canonical_json(entries)), "files": entries}


def load_sources(scifact_root: Path, cohort_path: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    cohort_raw = cohort_path.read_bytes()
    cohort = json.loads(cohort_raw)
    if cohort.get("sourceLockSha256") != COHORT_SOURCE_LOCK:
        raise ValueError("wrong fixed 243 cohort")
    pins = {pin["path"]: pin for pin in cohort["files"]}
    corpus = {item["doc_id"]: item for item in read_rows(scifact_root, "corpus.jsonl", pins)}
    dev = {item["id"]: item for item in read_rows(scifact_root, "claims_dev.jsonl", pins)}
    items = []
    for uid in cohort["caseIds"]:
        _, claim_id, document_id = uid.split("-")
        claim = dev.get(int(claim_id))
        if claim is None:
            continue
        document = corpus.get(int(document_id))
        if document is None:
            raise ValueError(f"missing corpus document for {uid}")
        annotations = claim["evidence"].get(document_id, [])
        labels = {item["label"] for item in annotations}
        if len(labels) > 1 or not labels <= {"SUPPORT", "CONTRADICT"}:
            raise ValueError(f"invalid official reference: {uid}")
        reference = "INSUFFICIENT" if not labels else "SUPPORTED" if labels == {"SUPPORT"} else "REFUTED"
        items.append(
            {
                "uid": uid,
                "claim": claim["claim"],
                "title": document["title"],
                "sentences": document["abstract"],
                "reference": reference,
                "rationales": [item["sentences"] for item in annotations],
            }
        )
    if len(items) != 61:
        raise ValueError(f"expected 61 fixed dev pairs, got {len(items)}")
    return items, {"cohortSha256": sha256(cohort_raw), "sourceLockSha256": cohort["sourceLockSha256"]}


def safe_model(
    model_dir: Path, num_labels: int, torch: Any, transformers: Any
) -> tuple[Any, Any, dict[str, Any]]:
    tree = secure_model_tree(model_dir)
    expected_tree = {
        2: "cd269da14492d12e1d47d1806207e9c0f6897399f887563084a65ab447f30e16",
        3: "3ff648b189ac905c3142b77508945ebda469c8b250ed34547098e60c97dcc377",
    }
    if tree["treeSha256"] != expected_tree[num_labels]:
        raise ValueError("Files differ from the registered public checkpoint")
    tokenizer = transformers.AutoTokenizer.from_pretrained(model_dir, local_files_only=True, use_fast=False)
    config = transformers.AutoConfig.from_pretrained(model_dir, local_files_only=True, num_labels=num_labels)
    model = transformers.AutoModelForSequenceClassification.from_config(config, attn_implementation="eager")
    weights_path = model_dir / "pytorch_model.bin"
    state = torch.load(weights_path, map_location="cpu", weights_only=True)
    if (
        not isinstance(state, dict)
        or not state
        or not all(isinstance(key, str) and torch.is_tensor(value) for key, value in state.items())
    ):
        raise ValueError("weights_only loader did not return a tensor state dictionary")
    missing, unexpected = model.load_state_dict(state, strict=False)
    if missing or unexpected:
        raise ValueError(f"checkpoint/model mismatch: missing={len(missing)} unexpected={len(unexpected)}")
    model.eval()
    return tokenizer, model, tree


def relation(label: str) -> str:
    return {"SUPPORT": "SUPPORTED", "CONTRADICT": "REFUTED", "NOT_ENOUGH_INFO": "INSUFFICIENT"}[label]


def run(
    items: list[dict[str, Any]], rationale_dir: Path, label_dir: Path
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    # Model loading is local; dependency and checkpoint acquisition is a separate step.
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    try:
        import torch
        import transformers
    except ImportError as error:
        raise RuntimeError("missing approved torch/transformers interpreter") from error
    torch.set_num_threads(1)
    r_tokenizer, r_model, r_tree = safe_model(rationale_dir, 2, torch, transformers)
    labels = ["CONTRADICT", "NOT_ENOUGH_INFO", "SUPPORT"]
    prepared, rationale_before = [], []
    with torch.no_grad():
        for item in items:
            pairs = [(sentence, item["claim"]) for sentence in item["sentences"]]
            raw_rationale = r_tokenizer(pairs, padding=True, truncation=False, return_tensors="pt")
            rationale_pre = int(raw_rationale["input_ids"].shape[1])
            if rationale_pre > 512:
                raise ValueError("OFFICIAL_RATIONALE_EXCEEDS_512_STOP")
            encoded = raw_rationale
            scores = torch.softmax(r_model(**encoded).logits, dim=1)[:, 1].tolist()
            selected = [index for index, score in enumerate(scores) if score >= 0.5]
            prepared.append((item, selected))
            rationale_before.append(rationale_pre)
    rationale_tokenizer_meta = (type(r_tokenizer).__name__, bool(getattr(r_tokenizer, "is_fast", False)))
    del r_model, r_tokenizer
    gc.collect()
    l_tokenizer, l_model, l_tree = safe_model(label_dir, 3, torch, transformers)
    results, before, after, truncated = [], [], [], 0
    with torch.no_grad():
        for item, selected in prepared:
            if not selected:
                prediction, pre, post, did_truncate = "INSUFFICIENT", 0, 0, False
            else:
                evidence = " ".join(item["sentences"][index] for index in selected)
                raw = l_tokenizer(evidence, item["claim"], truncation=False, return_tensors="pt")
                pre = int(raw["input_ids"].shape[1])
                packed = (
                    raw
                    if pre <= 512
                    else l_tokenizer(
                        evidence, item["claim"], truncation="only_first", max_length=512, return_tensors="pt"
                    )
                )
                post, did_truncate = int(packed["input_ids"].shape[1]), pre > 512
                prediction = relation(labels[int(torch.argmax(l_model(**packed).logits, dim=1).item())])
            before.append(pre)
            after.append(post)
            truncated += int(did_truncate)
            source = {
                "documentId": int(item["uid"].split("-")[-1]),
                "title": item["title"],
                "sentences": [
                    {"index": index, "text": sentence} for index, sentence in enumerate(item["sentences"])
                ],
            }
            results.append(
                {
                    "uid": item["uid"],
                    "sourceSha256": sha256(
                        json.dumps(source, ensure_ascii=False, separators=(",", ":")).encode()
                    ),
                    "questionSha256": sha256(item["claim"].encode()),
                    "predicted": prediction,
                    "selectedIndices": selected,
                    "labelTokensBefore": pre,
                    "labelTokensAfter": post,
                    "labelTruncated": did_truncate,
                    "correct": prediction == item["reference"],
                    "rationaleComplete": (not item["rationales"] and not selected)
                    or any(set(rationale) <= set(selected) for rationale in item["rationales"]),
                }
            )
    summary = {
        "cases": len(results),
        "labelCorrect": sum(row["correct"] for row in results),
        "groundedCorrect": sum(row["correct"] and row["rationaleComplete"] for row in results),
        "emptyRationale": sum(not row["selectedIndices"] for row in results),
        "labelTruncated": truncated,
        "labelTokensBefore": {"max": max(before), "sum": sum(before)},
        "labelTokensAfter": {"max": max(after), "sum": sum(after)},
        "rationaleTruncated": 0,
        "rationaleTokensBefore": {"max": max(rationale_before), "sum": sum(rationale_before)},
        "rationaleTokensAfter": {"max": max(rationale_before), "sum": sum(rationale_before)},
        "modelResidency": "SEQUENTIAL_SELECTOR_THEN_GC_THEN_LABEL",
        "attentionImplementation": "eager",
        "runtime": {
            "torch": torch.__version__,
            "transformers": transformers.__version__,
            "cpuThreads": 1,
            "rationaleTokenizer": rationale_tokenizer_meta[0],
            "labelTokenizer": type(l_tokenizer).__name__,
            "rationaleTokenizerFast": rationale_tokenizer_meta[1],
            "labelTokenizerFast": bool(getattr(l_tokenizer, "is_fast", False)),
        },
        "models": {"rationale": r_tree, "label": l_tree},
    }
    return results, summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scifact-root", type=Path, required=True)
    parser.add_argument(
        "--cohort",
        type=Path,
        default=Path("_research/completion_evidence_learning_v1/refutation-reach-cohort-20261202.json"),
    )
    parser.add_argument("--rationale-model", type=Path, required=True)
    parser.add_argument("--label-model", type=Path, required=True)
    parser.add_argument("--official-code", type=Path, required=True)
    parser.add_argument("--protocol", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    protocol = args.protocol.read_bytes()
    if sha256(protocol) != "7c50d957aad6f3ba2fca0d18b07b79cf94fad4c6ae5d57ff5b662a595e303fc8":
        raise ValueError("comparison protocol does not match the frozen specialist contract")
    revision = subprocess.run(
        [
            "git",
            "-c",
            "safe.directory=" + str(args.official_code.resolve()),
            "-C",
            str(args.official_code),
            "rev-parse",
            "HEAD",
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    if revision != CODE_COMMIT:
        raise ValueError("official code revision differs")
    items, sources = load_sources(args.scifact_root, args.cohort)
    rows, summary = run(items, args.rationale_model, args.label_model)
    payload = {
        "contract": "hswm-verisci-official-dev-overlap-diagnostic/v1",
        "scope": "OFFICIAL_SCIFACT_DEV_61_OVERLAP_CONDITIONED_NOT_INDEPENDENT_HELDOUT",
        "officialCodeCommit": CODE_COMMIT,
        "officialArtifacts": {"rationale": RATIONALE_URL, "label": LABEL_URL},
        "protocolSha256": sha256(protocol),
        "sources": sources,
        "summary": summary,
        "cases": rows,
    }
    args.output.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    write_once(args.output, canonical_json(payload))
    print(
        json.dumps(
            {
                "cases": summary["cases"],
                "labelCorrect": summary["labelCorrect"],
                "groundedCorrect": summary["groundedCorrect"],
                "outputSha256": sha256(canonical_json(payload)),
                "scope": payload["scope"],
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    main()
