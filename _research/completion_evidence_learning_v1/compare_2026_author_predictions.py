"""Re-grade the November 2026 authors' published verdicts on exact SciFact claim/document pairs."""

import argparse
import json
import math
from collections import Counter
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

from check_refutation_reach import COHORT, rows
from compare_sentence_retrieval import STUDY
from grade_open_comparison import HOLD, LABELS, cohort_data, paired, reference_score
from prepare_refutation_transfer import write_once

REV = "3a40641e15cb182c686e7fec2238348dc756744e"
BASE = f"https://raw.githubusercontent.com/plan28-06/Scientific_Claim_Verification_Pipeline/{REV}/Test"
NORMAL = "data/constructed_dataset/normalized_scifact.jsonl"
CACHE = "retrieval_cache.json"
PINS = {
    NORMAL: "fa614e11ff39578d441de051ce68a5979d71a8638207e58289bb62b265308773",
    CACHE: "260d5cd33ace8e002ac7d42d50eae6e1cbe480841538f4abe3e2dd8e09aa9b50",
    "results/qwen_results.json": "336f6ef1933db083869912add65574335b6c75911484a947e36ccf03cc9e7e9c",
    "results/qwen_metrics.json": "31276c8228538b526f9cf90b5b69f9456859242ef8e0bae24bceab5c42829b23",
    "results/llama_results.json": "bf10cec6f9c6a64c69677af990cd16fe74f4213dac13148058222c2a04fc4596",
    "results/llama_metrics.json": "43c84e42c10cb8202b05343537b39836232ac5d78fa1a653960aafc84c07453e",
    "results/mistral_results.json": "8bc75fa6256d7968b7f4fa90753bcdb44506def8b351dd81221936e48c148006",
    "results/mistral_metrics.json": "9c6fb9ce937ac0c1572f089e1ac14404213a51d9b4aa93cca149e9855d1c13e1",
}
LABEL = {"SUPPORTED": "SUPPORTED", "CONTRADICTED": "REFUTED", "NOT ENOUGH EVIDENCE": "INSUFFICIENT"}


def source(root, name):
    path = root / "Test" / name
    if not path.exists():
        with urlopen(BASE + "/" + name, timeout=60) as remote:
            raw = remote.read(15_000_001)
        if len(raw) > 15_000_000 or sha256(raw).hexdigest() != PINS[name]:
            raise ValueError(f"Unexpected public response: {name}")
        path.parent.mkdir(parents=True, exist_ok=True)
        write_once(path, raw)
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != PINS[name]:
        raise ValueError(f"Wrong author artifact: {name}")
    return raw


def unique(items):
    out = {}
    for row in items:
        if row["id"] in out:
            raise ValueError("Ambiguous author record ID")
        out[row["id"]] = row
    return out


def macro_f1(gold, pred):
    counts = Counter(zip(gold, pred, strict=True))
    f1 = []
    for label in LABELS:
        hits = counts[label, label]
        denom = sum(n * ((a == label) + (b == label)) for (a, b), n in counts.items())
        f1.append(2 * hits / denom if denom else 0.0)
    return sum(f1) / len(LABELS)


def joint_counts(ids, native, other, cases):
    cells = Counter((cases[i]["gold"], native[i], other[i]) for i in ids)
    return [[*labels, n] for labels, n in sorted(cells.items())]


NATIVE_SHA = "957b9944e71966c6cfc2d34a5fd3430740f816d3caaf0de4603aa3d34f1a9deb"


def native_labels(cases, decisions):
    raw = decisions.read_bytes()
    if sha256(raw).hexdigest() != NATIVE_SHA:
        raise ValueError("Unexpected native operator export")
    archive = json.loads(raw)
    native = archive["operatorDecisions"]
    if archive["study"] != STUDY or archive["cases"] != len(cases) or set(native) != set(cases):
        raise ValueError("Unexpected native study inventory")
    if any(native[k][field] != v[field] for k, v in cases.items()
           for field in ("sourceSha256", "questionSha256")):
        raise ValueError("Native source/claim inventory mismatch")
    result = {}
    for uid, row in native.items():
        label = row["independent"]["reasoned"]["category"]
        result[uid] = label if label in LABELS else HOLD
    return result


def evaluate(author_root, hydrated, decisions):
    cases = cohort_data(hydrated)
    hswm = native_labels(cases, decisions)
    pins = {p["path"]: p for p in json.loads(COHORT.read_bytes())["files"]}
    docs = {d["doc_id"]: d for d in rows(hydrated, "corpus.jsonl", pins)}
    claims = {
        c["id"]: c for name in ("claims_train.jsonl", "claims_dev.jsonl") for c in rows(hydrated, name, pins)
    }
    mapped = {}
    for key, row in unique(json.loads(line) for line in source(author_root, NORMAL).splitlines()).items():
        prefix, cid, did = key.split("_")
        if (
            prefix != "scifact"
            or claims[int(cid)]["claim"] != row["claim"]
            or docs[int(did)]["abstract"] != row["abstract"]
        ):
            raise ValueError("Author inputs differ from pinned upstream SciFact")
        mapped[key] = key.replace("_", "-")
    cache = unique(json.loads(source(author_root, CACHE)))
    intersection = {k: uid for k, uid in mapped.items() if uid in hswm}
    accepted = {}
    published = {}
    for model in ("qwen", "llama", "mistral"):
        predictions = unique(json.loads(source(author_root, f"results/{model}_results.json")))
        if set(predictions) != set(cache):
            raise ValueError("Author response inventory differs from evidence cache")
        labels = [LABEL[p["gold_label"]] for p in predictions.values()]
        outputs = [LABEL[p[model]["verdict"]] for p in predictions.values()]
        metrics = json.loads(source(author_root, f"results/{model}_metrics.json"))
        candidates = metrics.get("systems", metrics)
        measured = macro_f1(labels, outputs)
        if not any(
            isinstance(value, dict) and math.isclose(value.get("macro_f1", -1), measured, abs_tol=1e-8)
            for tag, value in candidates.items()
            if model in tag.lower() and "hybrid" not in tag.lower()
        ):
            raise ValueError("Failed to reproduce author's published single-model Macro-F1")
        published[model] = {"n": len(labels), "macroF1": measured}
        accepted[model] = {}
        for key, uid in intersection.items():
            if key not in predictions:
                continue
            row = predictions[key]
            evidence = row["retrieved_evidence"]
            if (
                row["claim"] != claims[int(uid.split("-")[1])]["claim"]
                or LABEL[row["gold_label"]] != cases[uid]["gold"]
            ):
                raise ValueError("Incompatible reference label or hypothesis")
            if evidence != cache[key]["retrieved_evidence"] or not 0 < len(evidence) <= 5:
                raise ValueError("Evidence does not match author's top-five cache")
            if len({e["sentence_index"] for e in evidence}) != len(evidence):
                raise ValueError("Duplicate retrieved sentence index")
            for sentence in evidence:
                idx = sentence["sentence_index"]
                if (
                    type(idx) is not int
                    or not 0 <= idx < len(cases[uid]["sentences"])
                    or sentence["sentence"] != cases[uid]["sentences"][idx]
                ):
                    raise ValueError("Retrieved sentence does not match original document")
            accepted[model][uid] = LABEL[row[model]["verdict"]]
    ids = sorted(set.intersection(*(set(v) for v in accepted.values())))

    def block(members):
        return {
            "n": len(members),
            "hswm": reference_score(members, hswm, cases),
            "authors": {
                m: {
                    "labels": reference_score(members, v, cases),
                    "jointCounts": joint_counts(members, hswm, v, cases),
                    "macroF1ThreeLabelsZeroWhenAbsent": macro_f1(
                        [cases[i]["gold"] for i in members], [v[i] for i in members]
                    )
                    if members
                    else None,
                    "pairedNativeVsAuthor": paired(members, hswm, v, cases) if members else None,
                }
                for m, v in accepted.items()
            },
            "hswmMacroF1ThreeLabelsZeroWhenAbsent": macro_f1(
                [cases[i]["gold"] for i in members], [hswm[i] for i in members]
            )
            if members
            else None,
        }

    return {
        "contract": "hswm-2026-authors-paired-regrade/v1",
        "authorCommit": REV,
        "inputPins": PINS,
        "authorSourcePairs": len(mapped),
        "sourceIdentitiesIn243": len(intersection),
        "matchedPairs": len(ids),
        "hswmPairsOutsideAuthorInputs": len(cases) - len(intersection),
        "missingAuthorOutputs": {m: len(intersection) - len(v) for m, v in accepted.items()},
        "passedAuthorFullBenchmarkCheck": published,
        "modelCalls": 0,
        "officialDev": block([i for i in ids if cases[i]["split"] == "dev"]),
        "overlap": block(ids),
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("--author-root", "--hydrated", "--decisions", "--out"):
        p.add_argument(k, required=True, type=Path)
    a = p.parse_args()
    result = evaluate(a.author_root, a.hydrated, a.decisions)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    write_once(a.out, (json.dumps(result, sort_keys=True, indent=2) + "\n").encode())
    print(
        json.dumps(
            {
                "matched": result["matchedPairs"],
                "officialDev": result["officialDev"]["n"],
                "hswm": result["overlap"]["hswm"]["correct"],
                "author": {m: v["labels"]["correct"] for m, v in result["overlap"]["authors"].items()},
            }
        )
    )
