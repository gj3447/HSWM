"""Create or independently check an aggregate-only snapshot of the December comparisons."""

import argparse
import json
import math
from hashlib import sha256
from pathlib import Path

from compare_2026_author_predictions import REV, evaluate, macro_f1
from grade_gemma4_dev import grade, macro
from grade_open_comparison import HOLD, LABELS, paired, reference_score, require
from prepare_refutation_transfer import write_once
from publication_snapshot import CONTEXT, HERE, ROOT, encoded, git, pin

PUBLIC = (
    "compare_2026_author_predictions.py", "compare_gemma4_dev.py", "current-open-comparison-protocol-20261203.md",
    "gemma4-dev-managed.sh", "grade_gemma4_dev.py", "grade_open_comparison.py", "publish_recent_comparison.py",
    "refutation-reach-cohort-20261202.json", "compare_open_nli.py", "check_refutation_reach.py",
    "compare_sentence_retrieval.py", "prepare_refutation_transfer.py", "publication_snapshot.py",
)
PREVIOUS = "bebc8036181ef69d6d5e1da2923655cac28f24e83c11d53fa196bb7c96cf204e"


def check_block(cells, first, second, comparison):
    cases, native, other = {}, {}, {}
    for gold, a, b, count in cells:
        require(gold in LABELS and a in (*LABELS, HOLD) and b in (*LABELS, HOLD), "unknown category")
        require(type(count) is int and 0 < count <= 243, "invalid joint cell count")
        for _ in range(count):
            i = len(cases)
            cases[i], native[i], other[i] = {"gold": gold}, a, b
    ids = list(cases)
    require(first == reference_score(ids, native, cases), "native score does not follow from joint counts")
    require(second == reference_score(ids, other, cases), "comparator score does not follow from joint counts")
    require((paired(ids, native, other, cases) if ids else None) == comparison, "incorrect paired counts")
    return ids, cases, native, other


def check(snapshot):
    require(snapshot["contract"] == "hswm-scifact-recent-comparison/v1", "wrong receipt")
    dev = snapshot["directDev"]
    ids, cases, a, b = check_block(dev["jointCounts"], dev["hswm"], dev["gemma"], dev["hswmVsGemma"])
    require(len(ids) == 61 and macro(ids, a, cases) == dev["hswmMacro"] and macro(ids, b, cases) == dev["gemmaMacro"], "bad dev scores")
    author = snapshot["releasedPredictions"]
    for key in ("officialDev", "overlap"):
        block = author[key]
        for record in block["authors"].values():
            ids, cases, a, b = check_block(record["jointCounts"], block["hswm"], record["labels"], record["pairedNativeVsAuthor"])
            require(len(ids) == block["n"], "wrong overlap count")
            if ids:
                gold = [cases[i]["gold"] for i in ids]
                for preds, f1 in ((a, block["hswmMacroF1ThreeLabelsZeroWhenAbsent"]), (b, record["macroF1ThreeLabelsZeroWhenAbsent"])):
                    require(math.isclose(macro_f1(gold, [preds[i] for i in ids]), f1), "wrong macro-F1")
    paths = [v for v in snapshot["prov:wasGeneratedBy"]["prov:used"] if "path" in v]
    require({v["path"] for v in paths} == {(HERE / n).relative_to(ROOT).as_posix() for n in PUBLIC}, "missing code pins")
    for entry in paths:
        blob = git("show", snapshot["gitRevision"] + ":" + entry["path"])
        require(pin(blob, entry["role"])["@id"] == entry["@id"], "Git pin mismatch")
    require(sha256((HERE / "receipts" / (PREVIOUS + ".json")).read_bytes()).hexdigest() == PREVIOUS, "predecessor mismatch")


def create(args):
    revision = git("rev-parse", "--verify", args.git_commit + "^{commit}").decode().strip()
    used = []
    for name in PUBLIC:
        path = HERE / name
        relative = path.relative_to(ROOT).as_posix()
        blob = git("show", revision + ":" + relative)
        require(path.read_bytes() == blob, "uncommitted scoring source: " + name)
        used.append({**pin(blob, name), "path": relative})
    for file, role in ((args.operators, "native-predictions"), (args.gemma, "gemma-predictions")):
        used.append(pin(file.read_bytes(), role))
    snapshot = {
        "@context": CONTEXT, "@type": "prov:Entity", "contract": "hswm-scifact-recent-comparison/v1",
        "gitRevision": revision, "prov:wasRevisionOf": {"@id": "urn:sha256:" + PREVIOUS},
        "prov:wasGeneratedBy": {"@type": "prov:Activity", "prov:used": used},
        "prov:hadPrimarySource": [
            {"@id": "https://arxiv.org/abs/2611.03093v2"},
            {"@id": "https://github.com/plan28-06/Scientific_Claim_Verification_Pipeline/tree/" + REV},
            {"@id": "https://aclanthology.org/2020.emnlp-main.609/"},
            {"@id": "https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf/tree/4b4a2c1d584be7264f87aac328a1bc739ce81b6c"},
        ],
        "jointColumns": ["reference", "HSWM reasoned", "comparator", "count"],
        "directDev": grade(args.hydrated, args.operators, json.loads(args.gemma.read_bytes())),
        "releasedPredictions": evaluate(args.author_root, args.hydrated, args.operators),
    }
    check(snapshot)
    raw = encoded(snapshot)
    out = HERE / "receipts" / (sha256(raw).hexdigest() + ".json")
    write_once(out, raw)
    print(out.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    make = sub.add_parser("create")
    for name in ("operators", "hydrated", "gemma", "author-root"):
        make.add_argument("--" + name, type=Path, required=True)
    make.add_argument("--git-commit", required=True)
    sub.add_parser("check").add_argument("receipt", type=Path)
    args = parser.parse_args()
    if args.action == "create":
        create(args)
    else:
        raw = args.receipt.read_bytes()
        require(args.receipt.stem == sha256(raw).hexdigest(), "content address mismatch")
        check(json.loads(raw))
        print("PASS")
