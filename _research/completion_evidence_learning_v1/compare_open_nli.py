"""Run the pinned open NLI model on the complete title and abstract. No reference labels enter inference."""

import argparse
import json
from hashlib import sha256
from pathlib import Path

from check_refutation_reach import COHORT, rows
from prepare_refutation_transfer import write_once
from refutation_nli_backend import OfflineNLI

LOCK = Path(__file__).with_name("refutation-nli-fp32-source-lock.json")
LABELS = {"contradiction": "REFUTED", "entailment": "SUPPORTED", "neutral": "INSUFFICIENT"}


def fingerprint(text):
    return sha256(text.encode()).hexdigest()


def inputs(hydrated):
    manifest = json.loads(COHORT.read_bytes())
    pins = {pin["path"]: pin for pin in manifest["files"]}
    if len(set(manifest["caseIds"])) != 243 or len(manifest["caseIds"]) != 243:
        raise ValueError("Fixed cohort inventory differs")
    documents = {doc["doc_id"]: doc for doc in rows(hydrated, "corpus.jsonl", pins)}
    questions = {
        c["id"]: c["claim"]
        for name in ("claims_train.jsonl", "claims_dev.jsonl")
        for c in rows(hydrated, name, pins)
    }
    for uid in sorted(manifest["caseIds"]):
        _, cid, did = uid.split("-")
        doc, question = documents[int(did)], questions[int(cid)]
        premise = doc["title"] + "\n" + " ".join(doc["abstract"])
        native = {
            "documentId": int(did),
            "title": doc["title"],
            "sentences": [{"index": i, "text": s} for i, s in enumerate(doc["abstract"])],
        }
        identity = {
            "uid": uid,
            "sourceSha256": fingerprint(json.dumps(native, ensure_ascii=False, separators=(",", ":"))),
            "premiseSha256": fingerprint(premise),
            "questionSha256": fingerprint(question),
        }
        yield identity, (premise, question)


def decision(score):
    labels = sorted(LABELS, key=lambda name: (-score[name], name))
    tied = [name for name in labels if score[name] == score[labels[0]]]
    hold = (
        "HOLD_TRUNCATED_UNREAD" if score["truncated"] else "HOLD_TIED_ARGMAX" if len(tied) > 1 else "SCORED"
    )
    return {
        "argmax": LABELS[tied[0]] if len(tied) == 1 else "HOLD",
        "argmaxLabels": tied,
        "truncationDisposition": hold,
        "scores": score,
    }


def score_inputs(hydrated, model):
    items = list(inputs(hydrated))
    output = []
    for start in range(0, len(items), 12):
        batch = items[start : start + 12]
        scores = model.score_many([pair for _, pair in batch])
        output.extend(
            {**identity, **decision(score)} for (identity, _), score in zip(batch, scores, strict=True)
        )
    return output


def artifact(result):
    model = json.loads(LOCK.read_bytes())["model"]
    return {
        "contract": "hswm-open-nli-full-abstract/v1",
        "model": model["repository"],
        "modelRevision": model["revision"],
        "modelOnnxSha256": model["file"]["local_sha256"],
        "precision": "fp32",
        "maxLength": 512,
        "cohortCases": len(result),
        "cohortManifestSha256": sha256(COHORT.read_bytes()).hexdigest(),
        "representation": "title + newline + abstract sentences joined with single spaces; original claim as hypothesis",
        "goldJoined": False,
        "rows": result,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("--model-dir", "--hydrated", "--out"):
        parser.add_argument(name, required=True, type=Path)
    args = parser.parse_args()
    scores = score_inputs(args.hydrated, OfflineNLI(args.model_dir, precision="fp32", max_length=512))
    raw = (json.dumps(artifact(scores), sort_keys=True, indent=2) + "\n").encode()
    args.out.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    write_once(args.out, raw)
    print(
        json.dumps(
            {
                "cases": len(scores),
                "truncated": sum(r["scores"]["truncated"] for r in scores),
                "artifactSha256": sha256(raw).hexdigest(),
            }
        )
    )


if __name__ == "__main__":
    main()
