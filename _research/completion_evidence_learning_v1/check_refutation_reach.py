"""Check which frozen automatic-refutation proofs are reachable on a fixed public cohort."""

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from refutation_evidence_repair import verify_refutation
from refutation_relation_witness import relation_witness

HERE = Path(__file__).resolve().parent
COHORT = HERE / "refutation-reach-cohort-20261202.json"


def rows(root, name, pins):
    data = (root / name).read_bytes()
    pin = pins[name]
    if len(data) != pin["bytes"] or hashlib.sha256(data).hexdigest() != pin["sha256"]:
        raise ValueError(f"SciFact revision mismatch: {name}")
    return [json.loads(line) for line in data.splitlines()]


def proofs(question, document):
    """Enumerate every evidence position that can independently authorize either proof."""
    sentences = document["abstract"]
    source = {
        "documentId": document["doc_id"],
        "title": document["title"],
        "sentences": [{"index": i, "text": text} for i, text in enumerate(sentences)],
    }
    raw = json.dumps(source, ensure_ascii=False, separators=(",", ":")).encode()
    digest = hashlib.sha256(raw).hexdigest()
    found = set()
    for i in range(len(sentences)):
        # Any direct proof over a larger citation set contains a successful singleton.
        direct = verify_refutation(question, raw, {"sourceSha256": digest, "indices": [i]}, "REFUTED")
        if direct["reason"] in {
            "SOURCE_BYTES_INVALID",
            "SOURCE_SCHEMA_INVALID",
            "SOURCE_SENTENCE_SCHEMA_INVALID",
            "SOURCE_SHA256_MISMATCH",
            "CERTIFICATE_SCHEMA_INVALID",
        }:
            raise ValueError(direct["reason"])
        if direct["status"] == "REFUTED":
            found.add("direct")
        if relation_witness(question, sentences, [i])["status"] == "VERIFIED":
            found.add("relation")
        # The only accepted multi-sentence relation requires this exact adjacent order.
        if i and relation_witness(question, sentences, [i - 1, i])["status"] == "VERIFIED":
            found.add("antecedent")
    return sorted(found)


def reference(claim, doc_id):
    annotations = claim["evidence"].get(str(doc_id), [])
    if doc_id not in claim["cited_doc_ids"] and not annotations:
        raise ValueError("Unannotated non-cited pair")
    labels = {entry["label"] for entry in annotations}
    mapping = {
        frozenset({"SUPPORT"}): "SUPPORTED",
        frozenset({"CONTRADICT"}): "REFUTED",
        frozenset(): "INSUFFICIENT",
    }
    return mapping[frozenset(labels)]


def evaluate(root, manifest):
    pins = {entry["path"]: entry for entry in manifest["files"]}
    docs = {d["doc_id"]: d for d in rows(root, "corpus.jsonl", pins)}
    claims = {
        c["id"]: c for split in ["claims_train.jsonl", "claims_dev.jsonl"] for c in rows(root, split, pins)
    }
    ids = manifest["caseIds"]
    if len(ids) != 243 or len(set(ids)) != len(ids):
        raise ValueError("Unexpected cohort")
    found, keys = {}, {}
    singletons = adjacent = 0
    for uid in ids:
        match = re.fullmatch(r"scifact-(\d+)-(\d+)", uid)
        if not match:
            raise ValueError("Invalid case id")
        cid, did = map(int, match.groups())
        found[uid] = proofs(claims[cid]["claim"], docs[did])
        keys[uid] = cid, did
        n = len(docs[did]["abstract"])
        singletons += n
        adjacent += max(n - 1, 0)
    # Reference labels and rationale indices play no role in retrieval or either proof.
    gold = {uid: reference(claims[cid], did) for uid, (cid, did) in keys.items()}
    accepted = {uid: reasons for uid, reasons in found.items() if reasons}
    return {
        "cases": len(ids),
        "references": dict(Counter(gold.values())),
        "reachableCaseIds": accepted,
        "reachableByReference": dict(Counter(gold[uid] for uid in accepted)),
        "singletonCitations": singletons,
        "adjacentPairs": adjacent,
        "sourceFiles": {name: pins[name]["sha256"] for name in sorted(pins)},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path, help="Directory containing the pinned public SciFact files")
    result = evaluate(parser.parse_args().data, json.loads(COHORT.read_bytes()))
    print(json.dumps(result, sort_keys=True, indent=2))
