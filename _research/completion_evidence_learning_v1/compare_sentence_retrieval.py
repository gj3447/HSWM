"""Compare citation recovery at equal per-case sentence budgets, without using gold for selection."""

import argparse
import ast
import json
import math
import re
from collections import Counter
from hashlib import sha256
from pathlib import Path

from check_refutation_reach import COHORT, reference, rows
from grade_open_comparison import native_source
from prepare_refutation_transfer import write_once

TOKEN = re.compile(r"(?u)\b\w\w+\b")
STOP_SOURCE = "https://raw.githubusercontent.com/scikit-learn/scikit-learn/daefc22f832177dcbb690369058e0ca776944188/sklearn/feature_extraction/_stop_words.py"
STOP_SHA = "a01553df3eb83162ce6120f466ba49f6f58d5fe872adbac4828323fc237037b7"
STUDY = "69a8248a0083610e22edad20c95636d714633d03225f989c0b9f85f3be0f564f"


def stop_words(path):
    raw = path.read_bytes()
    if sha256(raw).hexdigest() != STOP_SHA:
        raise ValueError("Unexpected scikit-learn stop-word revision")
    (assignment,) = ast.parse(raw).body
    if not isinstance(assignment, ast.Assign) or assignment.targets[0].id != "ENGLISH_STOP_WORDS":
        raise ValueError("Unexpected stop-word declaration")
    values = frozenset(ast.literal_eval(assignment.value.args[0]))
    if len(values) != 318 or not all(isinstance(w, str) for w in values):
        raise ValueError("Unexpected stop-word inventory")
    return values


def sentence_scores(question, sentences, stop):

    def counts(text):
        return Counter(t for t in TOKEN.findall(text.lower()) if t not in stop)

    docs = [counts(text) for text in sentences]
    df = Counter(t for doc in docs for t in doc)
    idf = {t: math.log((1 + len(docs)) / (1 + n)) + 1 for t, n in df.items()}
    query = {t: n * idf[t] for t, n in counts(question).items() if t in df}
    qnorm = math.sqrt(math.fsum(x * x for x in query.values()))

    def cosine(doc):
        norm = math.sqrt(math.fsum((n * idf[t]) ** 2 for t, n in doc.items()))
        dot = math.fsum(n * idf[t] * query.get(t, 0.0) for t, n in doc.items())
        return dot / (norm * qnorm) if norm and qnorm else 0.0

    return [cosine(doc) for doc in docs]


def first_k(scores, k):
    if not 0 <= k <= len(scores):
        raise ValueError("Invalid sentence budget")
    ranks = sorted(enumerate(scores), key=lambda pair: (-pair[1], pair[0]))
    return sorted(i for i, _score in ranks[:k])


def best_sentences(question, sentences, k, stop):
    return first_k(sentence_scores(question, sentences, stop), k)


def tie_upper_bound(scores, k, groups):
    """Could some ordering of cutoff ties recover a complete reference group?"""
    if k == 0:
        return False
    cutoff = sorted(scores, reverse=True)[k - 1]
    guaranteed = {i for i, value in enumerate(scores) if value > cutoff + 1e-12}
    eligible = {i for i, value in enumerate(scores) if value >= cutoff - 1e-12}
    return any(set(group) <= eligible and len(guaranteed | set(group)) <= k for group in groups)


def paired_recovery(keys, selections, gold):
    cells = Counter()
    for uid in keys:
        groups = gold[uid]["rationales"]
        if not groups:
            raise ValueError("Rationale recovery needs an annotated reference")
        h, lexical = (
            any(set(group) <= set(selections[uid][who]) for group in groups) for who in ("hswm", "tfidf")
        )
        cells[h, lexical] += 1
    return {
        "cases": len(keys),
        "both": cells[True, True],
        "hswmOnly": cells[True, False],
        "tfidfOnly": cells[False, True],
        "bothMiss": cells[False, False],
        "hswmComplete": cells[True, True] + cells[True, False],
        "tfidfComplete": cells[True, True] + cells[False, True],
        "zeroBudget": sum(not selections[i]["hswm"] for i in keys),
        "sentencesPerMethod": sum(len(selections[i]["hswm"]) for i in keys),
    }


def evaluate(hydrated, decisions_path, stop_source):
    stop = stop_words(stop_source)
    manifest = json.loads(COHORT.read_bytes())
    pins = {entry["path"]: entry for entry in manifest["files"]}
    docs = {r["doc_id"]: r for r in rows(hydrated, "corpus.jsonl", pins)}
    claims = {
        r["id"]: (r, split)
        for split in ("train", "dev")
        for r in rows(hydrated, f"claims_{split}.jsonl", pins)
    }
    raw = decisions_path.read_bytes()
    archive = json.loads(raw)
    decisions = archive["operatorDecisions"]
    if archive["study"] != STUDY or set(decisions) != set(manifest["caseIds"]) or len(decisions) != 243:
        raise ValueError("Wrong native evidence inventory")
    selected, sources, lexical_scores = {}, {}, {}
    for uid, outcomes in decisions.items():
        _, cid, did = uid.split("-")
        claim, split = claims[int(cid)]
        doc = docs[int(did)]
        if (
            outcomes["sourceSha256"] != sha256(native_source(doc).encode()).hexdigest()
            or outcomes["questionSha256"] != sha256(claim["claim"].encode()).hexdigest()
        ):
            raise ValueError(f"Claim/source digest mismatch for {uid}")
        signal = outcomes["independent"]["reasoned"]
        cited = signal["indices"] if signal["certificateValid"] else []
        n = len(doc["abstract"])
        if len(cited) != len(set(cited)) or any(type(i) is not int or not 0 <= i < n for i in cited):
            raise ValueError("Invalid citation")
        lexical_scores[uid] = sentence_scores(claim["claim"], doc["abstract"], stop)
        selected[uid] = {
            "hswm": cited,
            "tfidf": first_k(lexical_scores[uid], len(cited)),
        }
        sources[uid] = (claim, int(did), split)
    gold = {
        uid: {
            "split": split,
            "label": reference(c, did),
            "rationales": [r["sentences"] for r in c["evidence"].get(str(did), [])],
        }
        for uid, (c, did, split) in sources.items()
    }
    annotated = [uid for uid, r in gold.items() if r["rationales"]]
    strict = {
        uid: (
            choice
            if decisions[uid]["independent"]["reasoned"]["category"]
            in {"SUPPORTED", "REFUTED", "INSUFFICIENT"}
            else {"hswm": [], "tfidf": []}
        )
        for uid, choice in selected.items()
    }
    return {
        "schema": "hswm-paired-rationale-retrieval/v1",
        "study": STUDY,
        "cohortCases": len(selected),
        "method": "per-abstract unigram TF-IDF cosine, smooth IDF, raw TF, L2; ties by ascending sentence index",
        "stopListSha256": STOP_SHA,
        "completeIfAllCutoffTiesFavoredReference": sum(
            tie_upper_bound(lexical_scores[uid], len(selected[uid]["hswm"]), gold[uid]["rationales"])
            for uid in annotated
        ),
        "operatorExportSha256": sha256(raw).hexdigest(),
        "allAnnotated": paired_recovery(annotated, selected, gold),
        "requireValidFinalLabel": paired_recovery(annotated, strict, gold),
        "officialDevAnnotated": paired_recovery(
            [i for i in annotated if gold[i]["split"] == "dev"], selected, gold
        ),
        "refuted": paired_recovery([i for i in annotated if gold[i]["label"] == "REFUTED"], selected, gold),
    }, selected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("--hydrated", "--decisions", "--stop-words"):
        parser.add_argument(name, type=Path, required=True)
    parser.add_argument("--out", type=Path, help="Optional label-blind selection file")
    a = parser.parse_args()
    summary, selected = evaluate(a.hydrated, a.decisions, a.stop_words)
    if a.out:
        a.out.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        write_once(
            a.out,
            (
                json.dumps({"goldJoined": False, "selection": selected}, sort_keys=True, indent=2) + "\n"
            ).encode(),
        )
    print(json.dumps(summary, sort_keys=True, indent=2))


if __name__ == "__main__":
    main()
