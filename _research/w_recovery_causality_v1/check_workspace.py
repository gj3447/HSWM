"""Exercise the native workspace CLI, then reject interventions corrupted in an isolated fixture."""
import argparse
import copy
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from bundle import BASE, BUNDLE, EVIDENCE, PATH_RECEIPT, ROOT


def invoke(cli, checkout, *args, status=0):
    r = subprocess.run([cli, *args, "--checkout", checkout], text=True, capture_output=True, timeout=45)
    if r.returncode != status:
        raise ValueError(f"{args}: unexpected exit {r.returncode}: {r.stderr} {r.stdout[-450:]}")
    return json.loads(r.stdout)


def check(cli):
    def rows(name):
        result = invoke(cli, ROOT, "query", "w-causality", name)["result"]
        return [{k: v["value"] for k, v in r.items() if v is not None} for r in result]

    report = invoke(cli, ROOT, "validate", "w-causality")
    assert report["conforms"] and report["worktreeBindingsMatch"]
    recovery = json.loads((ROOT / EVIDENCE / "recovery.json").read_bytes())
    native = json.loads((ROOT / EVIDENCE / "native.json").read_bytes())
    reads = rows("cases")
    expected = {(group, r[key], r["arm"]): (r["correct"], r["branch"], r["output_sha256"])
                for group, key, data in [("judgment", "case", recovery["rows"]),
                                         ("availability", "member", recovery["observation_pair"])] for r in data}
    assert len(reads) == len(expected) == 44
    assert {(s["study"], s["caseId"], s["arm"]): (s["correct"] == "true", s["branch"], s["output"])
            for s in reads} == expected
    totals = rows("recovery")
    assert len(totals) == 10
    for r in totals:
        t = {case for (study, case, arm), (hit, _, _) in expected.items()
             if hit and study == r["study"] and arm == r["treatment"]}
        c = {case for (study, case, arm), (hit, _, _) in expected.items()
             if hit and study == r["study"] and arm == r["control"]}
        assert [int(r[k]) for k in ["paired", "treatmentCorrect", "controlCorrect", "gained", "lost"]] == [
            9 if r["study"] == "judgment" else 2, len(t), len(c), len(t-c), len(c-t)]
    choices = rows("choices")
    assert len(choices) == 6
    assert {(r["caseId"], r["plan"], r["actual"], r["zero"], r["restored"]) for r in choices} == {
        (r["case"], r["plan_sha256"], r["observed"], r["masked"], r["rescued"]) for r in native["choices"]}
    steps = rows("feedback")
    assert len(steps) == 18
    for projected, original in zip(steps, native["updates"], strict=True):
        assert (int(projected["step"]), projected["outcome"], projected["observedState"], projected["maskedState"]) == (
            original["step"], original["observed_outcome"], original["observed_state"], original["masked_state"])

    trial = json.loads((ROOT / PATH_RECEIPT).read_bytes())
    path_rows = {(r["case"], r["mask"]): r for r in trial["paths"]}
    policies = {p["vertex"]: p for p in trial["policies"]}
    compared = rows("path-pairs")
    assert len(compared) == 160
    seen = set()
    for r in compared:
        label, v = r["caseId"], r["vertex"]
        a, b = int(r["treatment"]), int(r["control"])
        bit = 1 << policies[v]["bit"]
        assert a ^ b == bit and a & bit
        assert (label, v, b) not in seen
        seen.add((label, v, b))
        treatment, control = path_rows[label, a], path_rows[label, b]
        assert (r["newRoute"], r["oldRoute"], r["newPicks"], r["oldPicks"]) == (
            " / ".join(treatment["vertices"]), " / ".join(control["vertices"]),
            " / ".join(treatment["choices"]), " / ".join(control["choices"]))
        assert (int(r["after"]), int(r["before"]), int(r["delta"])) == (
            treatment["aligned"], control["aligned"], treatment["aligned"] - control["aligned"])
    summaries = rows("path-effects")
    assert len(summaries) == len({(r["caseId"], r["vertex"]) for r in summaries}) == 10
    for r in summaries:
        pairs = [c for c in compared if (c["caseId"], c["vertex"]) == (r["caseId"], r["vertex"])]
        deltas = [int(c["delta"]) for c in pairs]
        assert [int(r[k]) for k in ("pairs", "othersInitial", "othersLearned", "minDelta", "maxDelta",
                                     "improved", "regressed", "routeChanged", "choicesChanged")] == [
            len(pairs), next(int(c["delta"]) for c in pairs if c["control"] == "0"),
            next(int(c["delta"]) for c in pairs if c["treatment"] == "31"), min(deltas), max(deltas),
            sum(d > 0 for d in deltas), sum(d < 0 for d in deltas),
            sum(c["oldRoute"] != c["newRoute"] for c in pairs), sum(c["oldPicks"] != c["newPicks"] for c in pairs)]
    support = rows("path-support")
    assert len(support) == len(trial["supports"]) == 12
    archive_evidence = "_research/multihop_activation_v1/restart-audit.2026-12-09.jsonld"
    audited = json.loads((ROOT / archive_evidence).read_bytes())["audit:policyReads"]
    reopened = {r["audit:atomUid"] for r in audited}
    for r in support:
        assert r.get("restartEvidence") == (archive_evidence if "policy:" + r["vertex"] in reopened else None)
    assert {(r["caseId"], r["vertex"], r["phase"], r["plan"], r["step"], r["trace"], r["initial"], r["learned"],
             r["initialContent"], r["learnedContent"]) for r in support} == {
        (r["case"], r["vertex"], r["phase"], r["plan_sha256"], r["step_sha256"], r["trace_sha256"], r["initial"],
         r["learned"], policies[r["vertex"]]["initial_sha256"], policies[r["vertex"]]["learned_sha256"])
        for r in trial["supports"]}

    manifest_path = "ontology/workspace/HSWM_WORKSPACE.v1.json"
    entry = next(e for e in json.loads((ROOT / manifest_path).read_bytes())["entries"] if e["id"] == "w-causality")
    bundle = json.loads((ROOT / BUNDLE).read_bytes())
    files = [manifest_path, BUNDLE, entry["document"], *entry["shapes"], *(q["path"] for q in entry["queries"]),
             *(b["path"] for b in bundle["artifact_bindings"])]
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder)
        for f in files:
            (tmp / f).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / f, tmp / f)
        subprocess.run(["git", "init", "-q", tmp], check=True)
        subprocess.run(["git", "-C", tmp, "add", "--", *files], check=True)
        assert invoke(cli, tmp, "validate", "w-causality")["conforms"]
        for label, who, field, replacement in [
            ("처치·대조 뒤집기", "judgment-both-vs-baseline", "HAS_TREATMENT", "judgment-baseline"),
            ("다른 실험 조건 혼입", "judgment-S21-outside-both", "USES_ARM", "availability-both"),
            ("과거 갱신 건너뛰기", "update-5", "PREVIOUS_STEP", "update-3"),
            ("계수 복원 방향 뒤집기", "state-rescued", "RESTORED_COEFFICIENTS_FROM", "state-masked"),
            ("처치 대상을 대조에서 이미 학습한 지점으로 교체", "path-pair-1-to-3", "CHANGES_VERTEX", "path-vertex-entry"),
            ("경로의 첫 지점을 말단으로 교체", "path-negative-0", "ENTRY_VERTEX", "path-vertex-left-leaf"),
            ("문헌 실험을 W 처치로 승격", "judgment", "w_intervention", True),
        ]:
            bad = copy.deepcopy(bundle)
            if field == "w_intervention":
                next(n for n in bad["nodes"] if n["uid"] == BASE + who)["properties"][field] = replacement
            else:
                next(e for e in bad["relations"] if e["from_uid"] == BASE + who and e["type"] == field)["to_uid"] = BASE + replacement
            (tmp / BUNDLE).write_text(json.dumps(bad))
            report = invoke(cli, tmp, "validate", "w-causality", status=1)
            assert not report["conforms"] and any(not s["conforms"] for s in report["shapes"]), label
            print("거부", label)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli", type=Path, default=ROOT / "src/hswm/effect-runtime/bin/hswm-workspace")
    check(parser.parse_args().cli.resolve())
