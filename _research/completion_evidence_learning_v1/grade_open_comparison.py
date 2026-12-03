"""Grade fixed predictions for the same claim/document pairs; never dispatch a model."""

import argparse
import json
import math
from collections import Counter
from hashlib import sha256
from pathlib import Path

from check_refutation_reach import COHORT, reference, rows

LABELS = ("SUPPORTED", "REFUTED", "INSUFFICIENT")
MAP = {"entailment": "SUPPORTED", "contradiction": "REFUTED", "neutral": "INSUFFICIENT"}
HOLD = "HOLD"


def digest(text):
    return sha256(text.encode()).hexdigest()


def ratio(n, total):
    return n / total if total else None


def require(condition, message):
    if not condition:
        raise ValueError(message)


def native_source(document):
    return json.dumps(
        {
            "documentId": document["doc_id"],
            "title": document["title"],
            "sentences": [{"index": i, "text": s} for i, s in enumerate(document["abstract"])],
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )


def cohort_data(hydrated):
    manifest = json.loads(COHORT.read_bytes())
    pins = {entry["path"]: entry for entry in manifest["files"]}
    docs = {doc["doc_id"]: doc for doc in rows(hydrated, "corpus.jsonl", pins)}
    claims, train_docs = {}, set()
    for split in ("train", "dev"):
        for claim in rows(hydrated, f"claims_{split}.jsonl", pins):
            require(claim["id"] not in claims, "Duplicate upstream claim")
            claims[claim["id"]] = (claim, split)
            if split == "train":
                train_docs.update(map(int, claim["cited_doc_ids"]))
                train_docs.update(map(int, claim["evidence"]))
    cases = {}
    for uid in manifest["caseIds"]:
        _, cid, did = uid.split("-")
        did = int(did)
        claim, split = claims[int(cid)]
        doc = docs[did]
        cases[uid] = {
            "gold": reference(claim, did),
            "split": split,
            "trainDoc": did in train_docs,
            "questionSha256": digest(claim["claim"]),
            "sourceSha256": digest(native_source(doc)),
            "premiseSha256": digest(doc["title"] + "\n" + " ".join(doc["abstract"])),
            "rationales": [a["sentences"] for a in claim["evidence"].get(str(did), [])],
            "sentences": doc["abstract"],
            "sentenceCount": len(doc["abstract"]),
        }
    require(len(cases) == len(manifest["caseIds"]) == 243, "Wrong fixed cohort")
    return cases


def reference_score(ids, predictions, cases):
    hits = Counter()
    gold, called = Counter(), Counter()
    for uid in ids:
        label, prediction = cases[uid]["gold"], predictions[uid]
        require(prediction in (*LABELS, HOLD), "Unknown prediction")
        gold[label] += 1
        called[prediction] += 1
        if prediction == label:
            hits[label] += 1
    return {
        "total": len(ids),
        "correct": hits.total(),
        "abstentions": called[HOLD],
        "accuracy": ratio(hits.total(), len(ids)),
        "hits": {k: hits[k] for k in LABELS},
        "gold": dict(gold),
        "predicted": dict(called),
        "refutationPrecision": ratio(hits["REFUTED"], called["REFUTED"]),
        "refutationRecall": ratio(hits["REFUTED"], gold["REFUTED"]),
    }


def paired(ids, first, second, cases):
    counts = Counter((first[i] == cases[i]["gold"], second[i] == cases[i]["gold"]) for i in ids)
    a, b = counts[True, False], counts[False, True]
    discordant = a + b
    tail = sum(math.comb(discordant, k) for k in range(min(a, b) + 1))
    return {
        "bothCorrect": counts[True, True],
        "firstOnly": a,
        "secondOnly": b,
        "bothWrong": counts[False, False],
        "twoSidedSignP": min(1.0, 2 * tail / 2**discordant),
    }


def valid_refutation(signal):
    return signal["category"] == "REFUTED" and signal["certificateValid"] and bool(signal["indices"])


def grounded(uid, category, indices, cases):
    case = cases[uid]
    if category != case["gold"]:
        return False
    if not case["rationales"]:
        return not indices
    return any(set(group) <= set(indices) for group in case["rationales"])


def queue_counts(selected, ids, cases):
    gold = sum(cases[i]["gold"] == "REFUTED" for i in ids)
    correct = sum(cases[i]["gold"] == "REFUTED" for i in selected)
    return {
        "selected": len(selected),
        "correct": correct,
        "false": len(selected) - correct,
        "precision": ratio(correct, len(selected)),
        "recall": ratio(correct, gold),
    }


def compare(cases, operators, artifact, cited_artifact=None):
    lock = json.loads(Path(__file__).with_name("refutation-nli-fp32-source-lock.json").read_bytes())["model"]
    require(
        artifact.get("modelRevision") == lock["revision"]
        and artifact.get("modelOnnxSha256") == lock["file"]["local_sha256"]
        and artifact.get("maxLength") == 512
        and artifact.get("precision") == "fp32"
        and artifact.get("cohortManifestSha256") == sha256(COHORT.read_bytes()).hexdigest(),
        "Open score model or cohort is not the registered revision",
    )
    ids = sorted(cases)
    nli = {r["uid"]: r for r in artifact["rows"]}
    require(
        artifact["goldJoined"] is False
        and len(artifact["rows"]) == len(nli) == len(ids)
        and set(operators) == set(nli) == set(ids),
        "Score and case inventories differ",
    )
    native, strict, argmax, common, agreed = {}, {}, {}, [], set()
    for uid in ids:
        row, original = nli[uid], operators[uid]
        for key in ("sourceSha256", "questionSha256"):
            require(original[key] == row[key] == cases[uid][key], f"{key} mismatch: {uid}")
        require(row["premiseSha256"] == cases[uid]["premiseSha256"], f"NLI premise mismatch: {uid}")
        signals = original["independent"]
        raw = signals["reasoned"]["category"]
        require(raw in (*LABELS, "SKIPPED", "INVALID"), "Unknown native result")
        native[uid] = raw if raw in LABELS else HOLD
        if valid_refutation(signals["direct"]) and valid_refutation(signals["reasoned"]):
            agreed.add(uid)
        scores = row["scores"]
        require(
            type(scores["truncated"]) is bool
            and all(0 <= scores[k] <= 1 for k in MAP)
            and abs(sum(scores[k] for k in MAP) - 1) < 1e-6,
            "Invalid model output",
        )
        top = max(scores[k] for k in MAP)
        winners = [MAP[k] for k in MAP if scores[k] == top]
        argmax[uid] = winners[0] if len(winners) == 1 else HOLD
        require(row["argmax"] == argmax[uid], f"Open score label mismatch: {uid}")
        strict[uid] = HOLD if scores["truncated"] else argmax[uid]
        if not scores["truncated"]:
            common.append(uid)

    def block(group):
        return {
            "hswm": reference_score(group, native, cases),
            "openNLI": reference_score(group, strict, cases),
            "pairedHswmVsOpen": paired(group, native, strict, cases),
        }

    def review_at_k(pool):
        selected = agreed.intersection(pool)
        ordered = sorted(pool, key=lambda uid: (-nli[uid]["scores"]["contradiction"], uid))
        ranked = ordered[: len(selected)]
        overlap = set(ranked).intersection(selected)
        return {
            "population": len(pool),
            "k": len(selected),
            "hswm": queue_counts(selected, pool, cases),
            "openNLI": queue_counts(ranked, pool, cases),
            "overlap": len(overlap),
            "trueInOverlap": sum(cases[i]["gold"] == "REFUTED" for i in overlap),
        }

    dev = [i for i in ids if cases[i]["split"] == "dev"]
    result = {
        "all": block(ids),
        "untruncated": block(common),
        "officialDev": block(dev),
        "officialTrain": block([i for i in ids if cases[i]["split"] == "train"]),
        "devWithPriorTrainingDoc": sum(cases[i]["trainDoc"] for i in dev),
        "withTruncatedArgmax": reference_score(ids, argmax, cases),
        "reviewAtEqualK": review_at_k(common),
    }

    if cited_artifact is not None:
        # These predictions came from the earlier frozen direction study, on the same 37 candidates.
        known = cited_artifact["decisions"]
        require({i for i in known if i.startswith("scifact-")} == agreed, "Different cited cohort")
        predicted = {}
        for uid in agreed:
            sign = known[uid]
            require(sign["hypothesisSha256"] == cases[uid]["questionSha256"], "Cited claim changed")
            signals = operators[uid]["independent"]
            cited = sorted(set(signals["direct"]["indices"]) | set(signals["reasoned"]["indices"]))
            premise = " ".join(cases[uid]["sentences"][i] for i in cited)
            require(sign["premiseSha256"] == digest(premise), "Cited evidence changed")
            nli_score = sign["nli"]
            maximum = max(nli_score[k] for k in MAP)
            winners = [MAP[k] for k in MAP if nli_score[k] == maximum]
            predicted[uid] = winners[0] if len(winners) == 1 and not nli_score["truncated"] else HOLD
        subset = sorted(agreed.intersection(common))
        result["citedInputDiagnostic"] = {
            "allCandidates": {
                "full": reference_score(agreed, strict, cases),
                "cited": reference_score(agreed, predicted, cases),
            },
            "untruncatedFullInput": {
                "full": reference_score(subset, strict, cases),
                "cited": reference_score(subset, predicted, cases),
                "pairedFullVsCited": paired(subset, strict, predicted, cases),
            },
        }
    return result


def compare_specialist(cases, operators, artifact):
    require(
        artifact.get("officialCodeCommit") == "68b98a56d93e0f9da0d2aab4e6c3294699a0f72e",
        "Unexpected specialist recipe",
    )
    ids = sorted(i for i in cases if cases[i]["split"] == "dev")
    records = {row["uid"]: row for row in artifact["cases"]}
    require(
        len(records) == len(artifact["cases"]) == 61 and set(ids) == set(records), "Wrong specialist subset"
    )
    hswm, specialist, h_grounded, s_grounded = {}, {}, {}, {}
    for uid, row in records.items():
        case = cases[uid]
        require(
            all(row[k] == case[k] for k in ("sourceSha256", "questionSha256")), "Different specialist input"
        )
        category = row["predicted"]
        selected = row["selectedIndices"]
        require(
            category in LABELS
            and len(set(selected)) == len(selected)
            and all(type(i) is int and 0 <= i < case["sentenceCount"] for i in selected),
            "Invalid specialist result",
        )
        h = operators[uid]["independent"]["reasoned"]
        hswm[uid] = h["category"] if h["category"] in LABELS else HOLD
        specialist[uid] = category
        h_grounded[uid] = h["certificateValid"] and grounded(uid, hswm[uid], h["indices"], cases)
        s_grounded[uid] = grounded(uid, category, selected, cases)
        require(
            row["correct"] == (category == case["gold"])
            and s_grounded[uid] == (row["correct"] and row["rationaleComplete"]),
            "Independent specialist re-score differs from runner",
        )

    def summary(group):
        consensus = [
            i
            for i in group
            if all(valid_refutation(operators[i]["independent"][op]) for op in ("direct", "reasoned"))
        ]
        rationale = {}
        for operator in ("hswm", "verisci"):
            cells = Counter()
            for uid in group:
                if not cases[uid]["rationales"]:
                    continue
                if operator == "hswm":
                    signal = operators[uid]["independent"]["reasoned"]
                    indices, label = signal["indices"], hswm[uid]
                else:
                    indices, label = records[uid]["selectedIndices"], specialist[uid]
                has_rationale = any(set(r) <= set(indices) for r in cases[uid]["rationales"])
                cells[
                    ("complete" if has_rationale else "incomplete")
                    + ("_label_right" if label == cases[uid]["gold"] else "_label_wrong")
                ] += 1
            rationale[operator] = dict(cells)
        return {
            "refutationQueue": queue_counts(consensus, group, cases),
            "positiveEvidenceAudit": rationale,
            "hswm": reference_score(group, hswm, cases),
            "verisci": reference_score(group, specialist, cases),
            "pairedHswmVsVerisci": paired(group, hswm, specialist, cases),
            "groundedHswm": sum(h_grounded[i] for i in group),
            "groundedVerisci": sum(s_grounded[i] for i in group),
            # Fixed-output recombinations locate scoring losses; neither model is rerun.
            "hswmLabelWithVerisciCitations": sum(
                grounded(i, hswm[i], records[i]["selectedIndices"], cases) for i in group
            ),
            "verisciLabelWithHswmCitations": sum(
                operators[i]["independent"]["reasoned"]["certificateValid"]
                and grounded(i, specialist[i], operators[i]["independent"]["reasoned"]["indices"], cases)
                for i in group
            ),
        }

    return {
        "officialDev": summary(ids),
        "devDocCitedInTrain": summary([i for i in ids if cases[i]["trainDoc"]]),
        "devDocAbsentInTrain": summary([i for i in ids if not cases[i]["trainDoc"]]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("hydrated", "operator_decisions", "open_scores"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--cited-scores", type=Path)
    parser.add_argument("--verisci-dev", type=Path)
    args = parser.parse_args()
    cases = cohort_data(args.hydrated)
    source = json.loads(args.operator_decisions.read_bytes())
    require(
        source["study"] == "69a8248a0083610e22edad20c95636d714633d03225f989c0b9f85f3be0f564f",
        "Unexpected native study",
    )
    result = compare(
        cases,
        source["operatorDecisions"],
        json.loads(args.open_scores.read_bytes()),
        json.loads(args.cited_scores.read_bytes()) if args.cited_scores else None,
    )
    if args.verisci_dev:
        result["specialist"] = compare_specialist(
            cases, source["operatorDecisions"], json.loads(args.verisci_dev.read_bytes())
        )
    print(json.dumps(result, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
