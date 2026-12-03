"""Publish or check aggregate results. This receipt never contains text or per-case model outputs."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

from compare_sentence_retrieval import STOP_SOURCE, STUDY, evaluate
from grade_open_comparison import (
    cohort_data,
    compare,
    compare_specialist,
    grounded,
    valid_refutation,
)
from prepare_refutation_transfer import write_once

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CONTEXT = {"@vocab": "urn:hswm:scifact-publication:", "prov": "http://www.w3.org/ns/prov#"}
SCHEMA = "hswm-scifact-publication/v1"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def encoded(data):
    return (json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args])


def pin(raw, role):
    return {"@id": "urn:sha256:" + sha(raw), "role": role, "bytes": len(raw)}


def label_block(block, second, paired_key):
    pair = block[paired_key]
    return {
        "n": block["hswm"]["total"],
        "hswmCorrect": block["hswm"]["correct"],
        "otherCorrect": block[second]["correct"],
        "both": pair["bothCorrect"],
        "hswmOnly": pair["firstOnly"],
        "otherOnly": pair["secondOnly"],
        "bothWrong": pair["bothWrong"],
    }


def review_counts(cases, predictions):
    result = {}
    for stage in ("reasoned", "sameLabel", "bothCited"):
        candidates = []
        for uid, output in predictions.items():
            direct = output["independent"]["direct"]
            if not valid_refutation(output["independent"]["reasoned"]):
                continue
            if stage == "reasoned" or (
                direct["category"] == "REFUTED" if stage == "sameLabel" else valid_refutation(direct)
            ):
                candidates.append(uid)
        correct = sum(cases[i]["gold"] == "REFUTED" for i in candidates)
        result[stage] = {"selected": len(candidates), "correct": correct, "false": len(candidates) - correct}
    return result


def create(args):
    require(not args.out_dir.is_file(), "Output directory is a file")
    require(re.fullmatch(r"[0-9a-f]{7,64}", args.git_commit), "Expected a Git commit ID")
    revision = git("rev-parse", "--verify", args.git_commit + "^{commit}").decode().strip()
    used = []
    public_files = (
        "scifact-review-paper-20261203.md",
        "open-comparison-protocol-20261203.md",
        "open-comparison-results-20261203.md",
        "grade_open_comparison.py",
        "compare_sentence_retrieval.py",
        "refutation-reach-cohort-20261202.json",
        "publication_snapshot.py",
    )
    if args.verisci_dev:
        public_files += (
            "hswm-scifact-paper.md",
            "hswm-scifact-paper.bib",
            "compare_verisci_dev.py",
            "verisci-cpu-cp311-requirements.txt",
        )
    for name in public_files:
        path = HERE / name
        relative = path.relative_to(ROOT).as_posix()
        raw = git("show", f"{revision}:{relative}")
        require(raw == path.read_bytes(), f"Public input does not match revision: {relative}")
        used.append({**pin(raw, name), "path": relative, "gitRevision": revision})

    def input_json(path, role):
        raw = path.read_bytes()
        used.append(pin(raw, role))
        return json.loads(raw)

    native = input_json(args.operator_decisions, "native-predictions")
    require(native["study"] == STUDY and native["cases"] == 243, "Wrong native study")
    cases = cohort_data(args.hydrated)
    operators = native["operatorDecisions"]
    open_scores = input_json(args.open_scores, "open-nli-predictions")
    comparison = compare(cases, operators, open_scores)
    retrieval, _ = evaluate(args.hydrated, args.operator_decisions, args.stop_words)
    used.append(
        {
            **pin(args.stop_words.read_bytes(), "sklearn-stoplist"),
            "prov:hadPrimarySource": {"@id": STOP_SOURCE},
        }
    )
    blocks = {
        k: label_block(comparison[k], "openNLI", "pairedHswmVsOpen")
        for k in ("all", "untruncated", "officialDev", "officialTrain")
    }
    metrics = {
        "hswmVsOpen": blocks,
        "hswmGrounded": sum(
            sig["certificateValid"] and grounded(uid, sig["category"], sig["indices"], cases)
            for uid, row in operators.items()
            for sig in [row["independent"]["reasoned"]]
        ),
        "reviewQueue": review_counts(cases, operators),
        "actualRefuted": sum(c["gold"] == "REFUTED" for c in cases.values()),
        "reviewAtEqualK": comparison["reviewAtEqualK"],
        "evidenceRetrieval": {k: retrieval[k] for k in ("allAnnotated", "officialDevAnnotated", "refuted")},
        "retrievalIfInvalidLabelHolds": retrieval["requireValidFinalLabel"],
        "tfidfTieUpperBound": retrieval["completeIfAllCutoffTiesFavoredReference"],
        "devDocCitedInTrain": comparison["devWithPriorTrainingDoc"],
        "hswmVsVeriSci": None,
    }
    if args.verisci_dev:
        specialist = input_json(args.verisci_dev, "verisci-dev-predictions")
        dedicated = compare_specialist(cases, operators, specialist)
        metrics["hswmVsVeriSci"] = {
            group: {
                **label_block(value, "verisci", "pairedHswmVsVerisci"),
                "hswmGrounded": value["groundedHswm"],
                "otherGrounded": value["groundedVerisci"],
            }
            for group, value in dedicated.items()
        }
    validate(metrics)
    basis = {
        "contract": SCHEMA,
        "nativeStudySha256": STUDY,
        "openModel": {
            "revision": open_scores["modelRevision"],
            "weightSha256": open_scores["modelOnnxSha256"],
            "maxTokens": open_scores["maxLength"],
            "precision": open_scores["precision"],
        },
        "prov:hadPrimarySource": [
            {"@id": "https://aclanthology.org/2020.emnlp-main.609/"},
            {
                "@id": "https://huggingface.co/cross-encoder/nli-deberta-v3-small/tree/"
                + open_scores["modelRevision"]
            },
        ],
        "gitRevision": revision,
        "metrics": metrics,
        "specialistStatus": "MEASURED" if args.verisci_dev else "UNMEASURED",
        "scope": "FIXED_EXPOSED_COHORT;POSTHOC_REVIEW_POLICY",
        "prov:used": used,
    }
    if args.verisci_dev:
        old = HERE / "receipts" / "ea5434aedf530524ea2aa13ec606610300740f0f02625295f7ad25883f5e019d.json"
        require(sha(old.read_bytes()) == old.stem, "Predecessor receipt digest mismatch")
        basis["prov:wasRevisionOf"] = {"@id": json.loads(old.read_bytes())["@id"]}
        basis["predecessorSha256"] = old.stem
        basis["verisci"] = {
            "officialCodeCommit": specialist["officialCodeCommit"],
            "rationaleModelTree": specialist["summary"]["models"]["rationale"]["treeSha256"],
            "labelModelTree": specialist["summary"]["models"]["label"]["treeSha256"],
            "rationaleInputsTruncated": specialist["summary"]["rationaleTruncated"],
            "labelInputsTruncated": specialist["summary"]["labelTruncated"],
            "publishedProcedure": "SciBERT rationale selector then FEVER+SciFact label predictor; supplied abstract",
        }
    identity = sha(encoded(basis))
    output = dict(basis)
    del output["prov:used"]
    output.update(
        {
            "@context": CONTEXT,
            "@type": "prov:Entity",
            "@id": "urn:hswm:publication-snapshot:" + identity,
            "prov:wasGeneratedBy": {
                "@id": "urn:hswm:publication-activity:" + identity,
                "@type": "prov:Activity",
                "prov:used": used,
            },
        }
    )
    raw = encoded(output)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    path = args.out_dir / (sha(raw) + ".json")
    write_once(path, raw)
    return path


def validate(m):
    def paired_block(row, n):
        require(
            all(
                type(row[k]) is int and 0 <= row[k] <= n
                for k in ("both", "hswmOnly", "otherOnly", "bothWrong")
            ),
            "Invalid paired counts",
        )
        require(
            row["n"] == sum(row[k] for k in ("both", "hswmOnly", "otherOnly", "bothWrong")) == n,
            "Paired denominator mismatch",
        )
        require(
            row["hswmCorrect"] == row["both"] + row["hswmOnly"]
            and row["otherCorrect"] == row["both"] + row["otherOnly"],
            "Label marginals differ from paired counts",
        )

    for name, n in (("all", 243), ("untruncated", 209), ("officialDev", 61), ("officialTrain", 182)):
        paired_block(m["hswmVsOpen"][name], n)
    require(
        0 <= m["hswmGrounded"] <= m["hswmVsOpen"]["all"]["hswmCorrect"],
        "Grounded count exceeds correct labels",
    )
    review = m["reviewQueue"]
    for label, n in (("reasoned", 46), ("sameLabel", 39), ("bothCited", 37)):
        r = review[label]
        require(
            r["selected"] == n
            and r["correct"] + r["false"] == n
            and 0 <= r["correct"] <= m["actualRefuted"] == 39
            and r["false"] >= 0,
            "Review queue counts differ",
        )
    limit = m["reviewAtEqualK"]
    require(
        limit["k"] == 26
        and limit["population"] == 209
        and all(
            limit[a]["selected"] == limit["k"] == limit[a]["correct"] + limit[a]["false"]
            for a in ("hswm", "openNLI")
        ),
        "Review budget differs",
    )
    for name, n in (("allAnnotated", 149), ("officialDevAnnotated", 36), ("refuted", 39)):
        r = m["evidenceRetrieval"][name]
        require(
            r["cases"] == n == sum(r[k] for k in ("both", "hswmOnly", "tfidfOnly", "bothMiss")),
            "Retrieval denominator differs",
        )
        require(
            r["hswmComplete"] == r["both"] + r["hswmOnly"]
            and r["tfidfComplete"] == r["both"] + r["tfidfOnly"],
            "Retrieval marginals differ",
        )
    require(
        m["evidenceRetrieval"]["allAnnotated"]["tfidfComplete"] <= m["tfidfTieUpperBound"] <= 149,
        "Invalid retrieval tie bound",
    )
    strict = m["retrievalIfInvalidLabelHolds"]
    require(
        strict["cases"] == 149
        and strict["hswmComplete"] == strict["both"] + strict["hswmOnly"]
        and strict["tfidfComplete"] == strict["both"] + strict["tfidfOnly"],
        "Strict retrieval arithmetic mismatch",
    )
    require(m["devDocCitedInTrain"] == 25, "Wrong specialist document overlap")
    if m["hswmVsVeriSci"] is not None:
        for name, n in (("officialDev", 61), ("devDocCitedInTrain", 25), ("devDocAbsentInTrain", 36)):
            r = m["hswmVsVeriSci"][name]
            paired_block(r, n)
            require(
                0 <= r["hswmGrounded"] <= r["hswmCorrect"] and 0 <= r["otherGrounded"] <= r["otherCorrect"],
                "Invalid specialist grounded score",
            )


def check(path):
    raw = path.read_bytes()
    record = json.loads(raw)
    require(path.stem == sha(raw) and raw == encoded(record), "Receipt byte digest mismatch")
    require(
        record["@context"] == CONTEXT and raw.count(b'"@context"') == 1 and record["contract"] == SCHEMA,
        "Unknown snapshot contract",
    )
    used = record["prov:wasGeneratedBy"]["prov:used"]
    basis = {k: v for k, v in record.items() if not k.startswith("@") and k != "prov:wasGeneratedBy"}
    identity = sha(encoded({**basis, "prov:used": used}))
    require(
        record["@id"] == "urn:hswm:publication-snapshot:" + identity
        and record["prov:wasGeneratedBy"]["@id"] == "urn:hswm:publication-activity:" + identity,
        "Graph identity mismatch",
    )
    for entry in used:
        if "path" in entry:
            require(entry["gitRevision"] == record["gitRevision"], "Git revision mismatch")
            relative = Path(entry["path"])
            require(
                not relative.is_absolute()
                and ".." not in relative.parts
                and relative.parts[0] == "_research",
                "Invalid public path",
            )
            content = git("show", record["gitRevision"] + ":" + relative.as_posix())
            require(
                pin(content, entry["role"])["@id"] == entry["@id"] and len(content) == entry["bytes"],
                "Public source digest mismatch",
            )
    require(
        record["specialistStatus"]
        == ("UNMEASURED" if record["metrics"]["hswmVsVeriSci"] is None else "MEASURED"),
        "Specialist status mismatch",
    )
    validate(record["metrics"])
    return {"ok": True, "receipt": path.stem, "specialist": record["specialistStatus"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    make = sub.add_parser("create")
    for flag in ("--hydrated", "--operator-decisions", "--open-scores", "--stop-words"):
        make.add_argument(flag, type=Path, required=True)
    make.add_argument("--verisci-dev", type=Path)
    make.add_argument("--git-commit", required=True)
    make.add_argument("--out-dir", type=Path, default=HERE / "receipts")
    verify = sub.add_parser("check")
    verify.add_argument("receipt", type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.receipt) if args.command == "check" else {"receipt": create(args).stem}))
