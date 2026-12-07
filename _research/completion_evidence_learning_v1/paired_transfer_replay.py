"""Retrospective transfer and selection ceiling on two archived paired studies, without model calls."""
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ARMS = ("direct", "reasoned")
SOURCE = "e72f1cada2ed5e903f24f57f11d2031cfc15c831cecfa72f6fa5a32eda88d052"
TARGET = "6891668318f5b3bef25ef2ac74cf7f985ea6ea1341a17b30ead2d03dbeb4d1ab"
# The November 9 review identified these two alternative sufficient references before output inspection.
REVIEWED_REFERENCES = {"T08": 1, "T14": 0}


def read_study(root, plan_hash):
    content = (root / "plan.json").read_bytes()
    if hashlib.sha256(content).hexdigest() != plan_hash:
        raise ValueError(f"Unexpected archived plan: {root.name}")
    plan = json.loads(content)
    cases = {}
    accepted_with_alternative = set()
    abstention = Counter()
    digest = hashlib.sha256()
    for case in plan["cases"]:
        if case["split"] != "test":
            continue
        case_id = case["id"]
        if case_id in cases:
            raise ValueError(f"Duplicate case: {case_id}")
        arms = {}
        predictions = {}
        for arm in ARMS:
            name = f"{case_id}-{arm}"
            raw = (root / "rows" / f"{name}.json").read_bytes()
            row = json.loads(raw)
            if (row["caseId"], row["operator"], row["split"], row["label"]) != (case_id, arm, "test", name):
                raise ValueError(f"Unmatched row: {name}")
            assessment = row["assessment"]
            if any(type(assessment[key]) is not bool for key in ("correct", "labelCorrect")):
                raise ValueError(f"Missing ground truth assessment: {name}")
            arms[arm] = assessment["correct"]
            prediction = json.loads(row["prediction"])["relation"] if row["prediction"] is not None else None
            gold = case["expected"]["relation"]
            if (prediction == gold) != assessment["labelCorrect"]:
                raise ValueError(f"Archived label score does not match the prediction: {name}")
            predictions[arm] = prediction
            if plan_hash == TARGET and case_id in REVIEWED_REFERENCES and not arms[arm]:
                citation = re.fullmatch(r"EVIDENCE:\s*(\d+(?:\s*,\s*\d+)*)", row["certificate"])
                if (assessment["reason"] == "REFERENCE_RATIONALE_MISSING" and assessment["labelCorrect"]
                        and assessment["actionCorrect"] and assessment["certificateValid"] and citation
                        and REVIEWED_REFERENCES[case_id] in map(int, citation[1].split(","))):
                    accepted_with_alternative.add((case_id, arm))
            digest.update(hashlib.sha256(raw).digest())
        # Negative control: assess label changes only; this operation cannot produce a citation.
        if all(label == "REFUTED" for label in predictions.values()):
            abstention[gold] += 1
        cases[case_id] = (case, arms)
    model = json.loads((root / "model.json").read_bytes())["id"]
    return plan, cases, model, digest.hexdigest(), accepted_with_alternative, dict(abstention)


def totals(cases):
    return {arm: sum(arms[arm] for _, arms in cases.values()) for arm in ARMS}


def choose(cases):
    """A tie keeps the original direct operator."""
    scores = totals(cases)
    return "reasoned" if scores["reasoned"] > scores["direct"] else "direct"


def summarize(cases):
    counts = Counter()
    neither = {}
    for case_id, (case, arms) in cases.items():
        if arms["direct"] and arms["reasoned"]:
            counts["both_correct"] += 1
        elif arms["direct"]:
            counts["direct_only"] += 1
        elif arms["reasoned"]:
            counts["reasoned_only"] += 1
        else:
            counts["neither"] += 1
            neither[case_id] = case["expected"]["relation"]
    return {**totals(cases), **{k: counts[k] for k in ("both_correct", "direct_only", "reasoned_only", "neither")},
            "oracle": len(cases) - counts["neither"], "neither_cases": neither}


def main():
    root = Path(".hswm-local")
    parent, source, src_model, src_hash, _, src_abstain = read_study(root / "judgment-quality-v2", SOURCE)
    child, target, tgt_model, tgt_hash, reviewed, tgt_abstain = read_study(root / "judgment-transfer-v1", TARGET)
    if (child["parentPlanSha256"] != SOURCE or src_model != tgt_model
            or parent["programs"] != child["programs"] or parent["sampling"] != child["sampling"]):
        raise ValueError("Unmatched operators, sampling, model ID or parent plan")
    if set(source) & set(target) or ({c["group"] for c, _ in source.values()}
                                   & {c["group"] for c, _ in target.values()}):
        raise ValueError("Source and target cases overlap")
    choice = choose(source)
    folds = {}
    for domain in child["domains"]:
        train = {k: v for k, v in target.items() if v[0]["domain"] != domain}
        test = {k: v for k, v in target.items() if v[0]["domain"] == domain}
        arm = choose(train)
        folds[domain] = {**summarize(test), "other_domains_choice": arm, "other_domains_correct": totals(test)[arm]}
    alternative = {key: (case, {arm: correct or (key, arm) in reviewed for arm, correct in scores.items()})
                   for key, (case, scores) in target.items()}
    return {"model_id": src_model, "source_rows_sha256": src_hash, "target_rows_sha256": tgt_hash,
            "source": summarize(source), "target": summarize(target), "source_choice": choice,
            "transferred_correct": totals(target)[choice], "domains": folds,
            "other_domains_total": sum(f["other_domains_correct"] for f in folds.values()),
            "reviewed_reference_sensitivity": summarize(alternative),
            "unanimous_refuted_gold_labels": {"source": src_abstain, "target": tgt_abstain}}


if __name__ == "__main__":
    print(json.dumps(main(), indent=2))
