"""Hydrate a fixed public VitaminC slice for evidence-only transfer checking.

This tool makes no model call.  It writes public source bytes plus separate
model-input and reference packets under an ignored local directory.  The
reference packet is never merged into the input packet.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import tempfile
from io import BytesIO
from itertools import islice
from pathlib import Path
from urllib.request import urlopen

REVISION = "e4daf445c059e87f61f0fbe47a52c1303eb27d89"
DATASET = "tals/vitaminc"
SPLIT = "dev"
ROWS = 100
DATA_SHA256 = "0f2dc4ebe005b6864fe7c0f90450fe064943f5b30ec9ecd653ecbc1bda75c47b"
DATA_BYTES = 27_826_302
LICENSE_SHA256 = "e5727854e203fc66d725caa6d8e97e541f64a906d1d15d19e63f32bb52134dd1"
LICENSE_BYTES = 513
BASE = f"https://huggingface.co/datasets/{DATASET}/resolve/{REVISION}"
NORMAL_SPACE = re.compile(r"\s+")


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def canonical_json(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def normalized(value: str) -> str:
    return NORMAL_SPACE.sub(" ", value).strip().casefold()


def write_once(path: Path, raw: bytes) -> None:
    if path.exists():
        if path.read_bytes() != raw:
            raise ValueError(f"existing artifact differs: {path}")
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        os.fchmod(handle.fileno(), 0o600)
        handle.write(raw)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        os.link(temporary, path)
    except FileExistsError:
        if path.read_bytes() != raw:
            raise ValueError(f"concurrently written artifact differs: {path}") from None
    finally:
        temporary.unlink(missing_ok=True)


def hydrate(url: str, expected_sha256: str, expected_bytes: int, target: Path) -> bytes:
    if target.exists():
        raw = target.read_bytes()
    else:
        with urlopen(url, timeout=60) as response:
            raw = response.read(expected_bytes + 1)
        if len(raw) != expected_bytes or digest(raw) != expected_sha256:
            raise ValueError("public source pin mismatch")
        write_once(target, raw)
    if len(raw) != expected_bytes or digest(raw) != expected_sha256:
        raise ValueError("hydrated source pin mismatch")
    return raw


def scifact_pair_digests(root: Path, lock_path: Path) -> set[str]:
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    files: dict[str, list[dict]] = {}
    for pin in lock["files"]:
        raw = (root / pin["path"]).read_bytes()
        if len(raw) != pin["bytes"] or digest(raw) != pin["sha256"]:
            raise ValueError(f"SciFact source pin mismatch: {pin['path']}")
        files[pin["path"]] = [json.loads(line) for line in raw.decode("utf-8").splitlines() if line]
    corpus = {row["doc_id"]: row for row in files["corpus.jsonl"]}
    pairs: set[str] = set()
    for claim in files["claims_train.jsonl"] + files["claims_dev.jsonl"]:
        document_ids = set(claim["cited_doc_ids"]) | {int(key) for key in claim["evidence"]}
        for document_id in document_ids:
            document = corpus.get(document_id)
            if document is not None:
                pairs.add(
                    digest(
                        f"{normalized(claim['claim'])}\n{normalized(' '.join(document['abstract']))}".encode()
                    )
                )
    return pairs


def relation(label: str) -> str:
    table = {
        "SUPPORTS": "SUPPORTED",
        "REFUTES": "REFUTED",
        "NOT ENOUGH INFO": "INSUFFICIENT",
        "NOTENOUGHINFO": "INSUFFICIENT",
    }
    try:
        return table[label.strip().upper()]
    except KeyError as error:
        raise ValueError(f"unsupported VitaminC label: {label!r}") from error


def prepare(output: Path, scifact_root: Path, lock_path: Path) -> dict[str, object]:
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    lock = json.loads(lock_path.read_bytes())
    prior_lock = output / "source-lock.json"
    if prior_lock.exists():
        prior = json.loads(prior_lock.read_text(encoding="utf-8"))
        if prior.get("scifact_overlap_check", {}).get("cohort_lock_sha256") != digest(lock_path.read_bytes()):
            raise ValueError("source lock differs; use a new ignored --output directory")
    raw = hydrate(f"{BASE}/{SPLIT}.jsonl", DATA_SHA256, DATA_BYTES, output / f"vitaminc-{SPLIT}.jsonl")
    license_bytes = hydrate(f"{BASE}/LICENSE", LICENSE_SHA256, LICENSE_BYTES, output / "LICENSE")
    rows = [json.loads(line) for line in islice(BytesIO(raw), ROWS)]
    if len(rows) != ROWS:
        raise ValueError("fixed contiguous VitaminC slice unavailable")
    excluded = scifact_pair_digests(scifact_root, lock_path)
    inputs, references = [], []
    for index, row in enumerate(rows):
        claim, evidence, uid = row.get("claim"), row.get("evidence"), row.get("unique_id")
        if not all(isinstance(value, str) and value.strip() for value in (claim, evidence, uid)):
            raise ValueError(f"malformed VitaminC row {index}")
        overlap = digest(f"{normalized(claim)}\n{normalized(evidence)}".encode())
        if overlap in excluded:
            raise ValueError(f"SciFact normalized claim/source overlap at fixed row {index}")
        local_uid = f"vitaminc-{REVISION[:12]}-{SPLIT}-{index:03d}-{uid}"
        inputs.append(
            {
                "uid": local_uid,
                "question": claim,
                "sentences": [evidence],
                "cited": [0],
                "candidate": "EVIDENCE_ONLY_NO_MODEL_PREDICTION",
            }
        )
        references.append({"uid": local_uid, "reference": relation(row.get("label", ""))})
    if {item["reference"] for item in references} != {"SUPPORTED", "REFUTED", "INSUFFICIENT"}:
        raise ValueError("fixed contiguous slice is not a three-way set")
    write_once(output / "inputs.jsonl", b"".join(canonical_json(item) for item in inputs))
    write_once(output / "references.jsonl", b"".join(canonical_json(item) for item in references))
    manifest = {
        "contract": "hswm-refutation-transfer-input/v1",
        "dataset": DATASET,
        "revision": REVISION,
        "split": SPLIT,
        "selection": "contiguous public rows 0..99; selection is fixed before label scoring",
        "license": {"url": f"{BASE}/LICENSE", "sha256": LICENSE_SHA256, "bytes": len(license_bytes)},
        "source": {"url": f"{BASE}/{SPLIT}.jsonl", "sha256": DATA_SHA256, "bytes": len(raw)},
        "inputs": {
            "path": "inputs.jsonl",
            "sha256": digest(b"".join(canonical_json(item) for item in inputs)),
            "cases": len(inputs),
        },
        "references": {
            "path": "references.jsonl",
            "sha256": digest(b"".join(canonical_json(item) for item in references)),
        },
        "scifact_overlap_check": {
            "method": "exact normalized claim-plus-source SHA-256 against every pinned SciFact train/dev cited pair; stricter superset of 243 and earlier 30",
            "cohort_lock_sha256": digest(lock_path.read_bytes()),
            "source_lock_sha256": lock.get("sourceLockSha256"),
            "compared_pairs": len(excluded),
            "overlaps": 0,
        },
        "evaluation_scope": "EVIDENCE_ONLY_CANDIDATES; no model prediction, direct/reasoned comparison, model call, or efficacy result",
    }
    write_once(output / "source-lock.json", canonical_json(manifest))
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, default=Path(".hswm-local/refutation-transfer-20261203-reach-cohort")
    )
    parser.add_argument("--scifact-root", type=Path, required=True)
    parser.add_argument(
        "--scifact-lock",
        type=Path,
        default=Path("_research/completion_evidence_learning_v1/refutation-reach-cohort-20261202.json"),
    )
    args = parser.parse_args()
    manifest = prepare(args.output, args.scifact_root, args.scifact_lock)
    print(
        json.dumps(
            {
                "dataset": manifest["dataset"],
                "revision": manifest["revision"],
                "split": manifest["split"],
                "cases": manifest["inputs"]["cases"],
                "source_sha256": manifest["source"]["sha256"],
                "inputs_sha256": manifest["inputs"]["sha256"],
                "references_sha256": manifest["references"]["sha256"],
                "overlaps": manifest["scifact_overlap_check"]["overlaps"],
                "evaluation_scope": manifest["evaluation_scope"],
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    main()
