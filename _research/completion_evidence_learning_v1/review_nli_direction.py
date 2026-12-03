"""Measure a local FP32 entailment/neutral signal for the refutation review queue."""

import argparse
import json
import subprocess
from collections import Counter
from hashlib import sha256
from io import BytesIO
from itertools import islice
from pathlib import Path

from check_refutation_reach import COHORT, reference, rows
from prepare_refutation_transfer import DATA_SHA256, relation, write_once
from refutation_nli_backend import OfflineNLI

HERE = Path(__file__).resolve().parent
DIVERT = "REVIEW_OPPOSING_OR_INSUFFICIENT"
RETAIN = "ORIGINAL_HOLD_PRIORITY"
TRUNCATED = "HOLD_TRUNCATED_UNREAD"


def text_hash(text):
    return sha256(text.encode()).hexdigest()


def disposition(score):
    if score["truncated"]:
        return TRUNCATED
    other = max(score["entailment"], score["neutral"])
    return DIVERT if other >= 0.80 and other >= score["contradiction"] else RETAIN


def scifact_inputs(prepared, hydrated):
    command = [
        "node",
        str(HERE / "score_paired_accuracy_20261202.mjs"),
        str(prepared),
        str(hydrated),
        "--refutation-review",
    ]
    review = json.loads(subprocess.check_output(command, timeout=180))
    pins = {entry["path"]: entry for entry in json.loads(COHORT.read_bytes())["files"]}
    documents = {r["doc_id"]: r for r in rows(hydrated, "corpus.jsonl", pins)}
    claims = {
        r["id"]: r for name in ("claims_train.jsonl", "claims_dev.jsonl") for r in rows(hydrated, name, pins)
    }
    pairs, reference_keys = [], {}
    for uid, entry in sorted(review["refutationQueue"].items()):
        if entry["status"] != "PRIORITY_BOTH_R":
            continue
        _, cid, did = uid.split("-")
        claim, document = claims[int(cid)], documents[int(did)]
        source = {
            "documentId": int(did),
            "title": document["title"],
            "sentences": [{"index": i, "text": text} for i, text in enumerate(document["abstract"])],
        }
        if (
            text_hash(json.dumps(source, separators=(",", ":"), ensure_ascii=False)) != entry["sourceSha256"]
            or text_hash(claim["claim"]) != entry["questionSha256"]
        ):
            raise ValueError("Source or claim differs from the paired ledger")
        premise = " ".join(document["abstract"][i] for i in entry["cited"])
        pairs.append((uid, premise, claim["claim"]))
        reference_keys[uid] = (claim, int(did))
    if len(pairs) != 37:
        raise ValueError("Unexpected registered priority cohort")
    return pairs, reference_keys


def transfer_inputs(path):
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != DATA_SHA256:
        raise ValueError("VitaminC revision mismatch")
    block = [json.loads(line) for line in islice(BytesIO(raw), 100, 200)]
    if len(block) != 100:
        raise ValueError("Incomplete transfer block")
    pairs = [
        (f"vitaminc-dev-{i:03d}-{r['unique_id']}", r["evidence"], r["claim"])
        for i, r in enumerate(block, 100)
    ]
    return pairs, block


def infer(pairs, model):
    outcomes = {}
    for start in range(0, len(pairs), 12):
        batch = pairs[start : start + 12]
        scores = model.score_many([(p, q) for _, p, q in batch])
        for (uid, premise, hypothesis), score in zip(batch, scores, strict=True):
            if uid in outcomes:
                raise ValueError("Duplicate input identity")
            outcomes[uid] = {
                "premiseSha256": text_hash(premise),
                "hypothesisSha256": text_hash(hypothesis),
                "nli": score,
                "disposition": disposition(score),
            }
    return outcomes


def summarize(decisions, labels):
    buckets = {key: Counter() for key in (RETAIN, DIVERT, TRUNCATED)}
    for uid, label in labels.items():
        buckets[decisions[uid]["disposition"]][label] += 1
    return {"cases": len(labels), "byDispositionAndGold": buckets}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("prepared", "hydrated", "vitaminc_dev"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    primary, keys = scifact_inputs(args.prepared, args.hydrated)
    transfer, block = transfer_inputs(args.vitaminc_dev)
    decisions = infer(primary + transfer, OfflineNLI(args.model_dir, precision="fp32"))
    main_refs = {uid: reference(claim, did) for uid, (claim, did) in keys.items()}
    external_refs = {uid: relation(r["label"]) for (uid, _, _), r in zip(transfer, block, strict=True)}
    summary = {
        "contract": "hswm-review-nli-direction/v2",
        "automaticRefutation": False,
        "primary": summarize(decisions, main_refs),
        "conditionalTransfer": summarize(decisions, external_refs),
    }
    args.out.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    write_once(
        args.out, (json.dumps({**summary, "decisions": decisions}, sort_keys=True, indent=2) + "\n").encode()
    )
    print(json.dumps(summary, sort_keys=True))


if __name__ == "__main__":
    main()
