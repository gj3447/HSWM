"""Run upper-W adaptation with three isolated native journals and fresh evaluation processes."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess

from syntax_adaptation_data import DIR, NATURAL, PARSED, PROTOCOL, inputs, pinned
from syntax_goal import digest, dumps, need, predict

HERE = Path(__file__).resolve().parent
TRAINING = "afc9974db7baf831120f70fd57d054d141ccfa496836ec03a709411d0eee2db0"
NS = "urn:hswm:syntax-adaptation:v1:"


def worker(phase, directory, rows, bindings, start=None, *, feature_visible=None, matched_mode=None, goal_visible=None):
    packet = dict(rows=rows, bindings=bindings, start=start)
    if feature_visible is not None:
        packet.update(profile="export-function/v1", exposeFeature=feature_visible)
    if matched_mode is not None:
        need(phase=="fit" and matched_mode in ("repeat","complement") and feature_visible is True, "Invalid matched phase")
        packet["matchedMode"] = matched_mode
    if goal_visible is not None:
        need(isinstance(goal_visible,bool) and feature_visible is not None, "Invalid goal profile")
        packet.update(profile="syntax-goal/v1", exposeGoal=goal_visible)
    with subprocess.Popen(["node", HERE/"syntax-adaptation-worker.mjs", phase, directory], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, env={k: v for k, v in os.environ.items() if k == "PATH"}) as p:
        try:
            output, _ = p.communicate(dumps(packet), timeout=360 if goal_visible is not None else 240)
        except subprocess.TimeoutExpired:
            p.kill()
            p.communicate()
            raise
        need(p.returncode == 0, f"Native {phase} worker exited {p.returncode}")
        result = json.loads(output)
        need((result["pid"], result["parentPid"], result["phase"]) == (p.pid, os.getpid(), phase), "Worker identity mismatch")
        if start is not None:
            need(result["start"] == start, "Readback differs from the writer")
        return result


def checked_rows(run, expected, truth, oracle=None):
    state = run["start"]
    revision, pin = state["revision"], state["policySha256"]
    need(len(run["rows"]) == len(expected), "Wrong row count")
    for row, item in zip(run["rows"], expected, strict=True):
        sha, branch = row["sha"], row["branch"]
        need(sha == item["sha"] and (row["revision"], row["policy"]) == (revision, pin), "Wrong source or W read")
        observed = item["forecasts"][branch]
        need(("inputTrace" in row) == ("upperTrace" in observed) and
             (row["prediction"], row["lowerTrace"], row.get("inputTrace")) ==
             (observed["prediction"], observed["trace"], observed.get("upperTrace")), "Delegate identity differs")
        if oracle:
            label = truth[sha][oracle]
            need(row["oracle"] == oracle and row["observedPass"] == label and
                 row["reward"] == int((row["prediction"] == "1") == label), "Feedback not grounded in the oracle")
            revision += 1
            pin = row["successor"]
    need((revision, pin) == (run["end"]["revision"], run["end"]["policySha256"]), "Successor not consumed")
    if oracle:
        need(run["end"]["feedbackSha256"] == run["rows"][-1]["feedback"], "Final W lost the last feedback")
    else:
        need(run["end"] == state, "Audit changed journal")


def paired(audit, truth, arms):
    metrics, comparisons = [], []
    for goal in ("commonjs", "module"):
        scores = {}
        for arm, result in arms.items():
            rows = result["rows"]
            scores[arm] = {row["sha"]:(row["prediction"] == "1") == truth[row["sha"]][goal] for row in rows}
            metrics.append({"@id": NS+goal+"-"+arm,"@type":"Score","arm":arm,"goal":goal,
                            "correct":sum(scores[arm].values()),"total":len(audit)})
        for control in ("frozen", "legacy"):
            before, after = scores[control], scores["new"]
            gains = sorted(k for k in before if after[k] and not before[k])
            losses = sorted(k for k in before if before[k] and not after[k])
            comparisons.append({"@id":NS+goal+"-vs-"+control,"@type":"Contrast","goal":goal,"treatment":"new",
                                "control":control,"gains":gains,"losses":losses,"gained":len(gains),"lost":len(losses)})
    return metrics, comparisons


def copy_partition(source, target):
    # Journal slots and objects must remain hard links within each otherwise independent copy.
    copied = {}
    def clone(src, dst):
        info = os.stat(src)
        inode = (info.st_dev, info.st_ino)
        if inode in copied:
            return os.link(copied[inode], dst)
        shutil.copy2(src, dst)
        copied[inode] = dst
    shutil.copytree(source, target, copy_function=clone)


def run(stores, cache, fetch):
    need(not stores.exists(), "Use a new run directory")
    stores.mkdir(mode=0o700, parents=False)
    training = pinned(DIR / (TRAINING+".json"), TRAINING)
    warm, adapt, audit, truth, bindings = inputs(training, cache, fetch)
    def labeled(rows, goal):
        return [{**r, "observation":{"goal":goal, "pass":truth[r["sha"]][goal]}} for r in rows]
    base = stores/"frozen"
    base.mkdir()
    origin = worker("warm", base, labeled(warm,"commonjs"), bindings)
    (stores/"warm.json").write_bytes(dumps(origin))
    checked_rows(origin, warm, truth, "commonjs")
    need(origin["end"]["revision"] == 8 and origin["end"]["visits"] == [4,4], "Original routing not reproduced")
    fits = {}
    for arm, goal in (("legacy","commonjs"), ("new","module")):
        target = stores/arm
        copy_partition(base, target)
        fit = worker("fit",target,labeled(adapt,goal),bindings,origin["end"])
        (stores/(arm+"-fit.json")).write_bytes(dumps(fit))
        checked_rows(fit, adapt, truth, goal)
        need(fit["end"]["revision"] == 24 and sum(fit["end"]["visits"]) == 24, "Missing native admission")
        fits[arm] = fit
    results = {}
    for arm in ("frozen","legacy","new"):
        history = origin["rows"] + (fits[arm]["rows"] if arm in fits else [])
        inputs_seen = warm + (adapt if arm in fits else [])
        data = [{"branch":h["branch"],"insideTemplate":i["inside"]} for h,i in zip(history,inputs_seen,strict=True)]
        end = fits[arm]["end"] if arm in fits else origin["end"]
        checked = worker("audit",stores/arm,audit,bindings,end)
        (stores/(arm+"-audit.json")).write_bytes(dumps(checked))
        checked_rows(checked, audit, truth)
        for row, case in zip(checked["rows"],audit,strict=True):
            need(predict(data,[h["reward"] for h in history],case["inside"]) == row["branch"], "Independent ridge replay differs")
        results[arm] = checked
    need(len({r["pid"] for r in (origin, *fits.values(), *results.values())}) == 6, "Distinct worker witnesses missing")
    metrics, contrasts = paired(audit,truth,results)
    gate = next(row for row in contrasts if row["goal"] == "module" and row["control"] == "legacy")
    evidence = []
    for arm, result in [("base",origin),*fits.items(),*results.items()]:
        # Retain the parent/child comparison result and all exact evidence pins. PIDs stay local.
        evidence.append({"@id":NS+arm+"-"+result["phase"],"@type":"NativeRun","arm":arm,"phase":result["phase"],
                         "start":result["start"],"end":result["end"],"rows":[{**r,"ordinal":i+1} for i,r in enumerate(result["rows"])]})
    public = {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#"},"@id":NS+"experiment","@type":"prov:Activity",
              "prov:used":[{"@id":"urn:sha256:"+pin} for pin in (PROTOCOL,TRAINING,PARSED,NATURAL)],
              "study":"ONLINE_UPPER_W_WITH_RECORDED_LOWER_FORECASTS","processWitness":"SPAWNED_PID_AND_PARENT_MATCH",
              "nodeVersion":"v24.20.0","newModelCalls":0,"sharedWrites":0,"isolatedLearningAdmissions":40,
              "syntaxChecks":len(truth)*2,"requestedFitGoal":"module","workers":evidence,"scores":metrics,"contrasts":contrasts,
              "checkerResults":[{"@id":NS+"oracle-"+sha,"@type":"Oracle","sha":sha,**labels} for sha,labels in truth.items()],
              "criterion":{"@id":NS+"recovery","declaredJudge":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},
                           "pass":gate["gained"]>=1 and gate["lost"]==0,"compares":{"@id":gate["@id"]}},
              "sources":{name:digest((HERE/name).read_bytes()) for name in (
                  "syntax_adaptation.py","syntax_adaptation_data.py","syntax-adaptation-worker.mjs","syntax_goal.py")}}
    return public


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--stores", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true")
    args = parser.parse_args()
    print(dumps(run(args.stores,args.cache,args.fetch)).decode(), end="")
