"""Extract independent, paired lower responses and join only digest-verified public JavaScript inputs."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

from syntax_adaptation import TRAINING
from syntax_adaptation_data import DIR, NATURAL, TEST262, inputs, pinned, testcase
from syntax_goal import digest, dumps, evaluate, need, source_bytes

HERE = Path(__file__).resolve().parent
CONTEXT = "153e1c94a3764dcf2840a9913dbee46ec352e0f2cd9d2b3316987c9fd9df7205"
FIXED = "e97e065ad1c0dc2c6182fb31d26bdd82f94823ea913fc4a5919f222bb8f07d0a"
PROTOCOL = "45b679829ee3a020dd34216041cf467b69ab42edb1bac71fcbc0fc950881a4cd"
BRANCHES = ("bias", "contextual")


def extract(directory, *, group="cjs-export", protocol=PROTOCOL):
    need(group in ("cjs-export","cjs-import","esm-return"),"Unsupported sealed group")
    assigned_goal = "ESM" if group == "esm-return" else "CJS"
    results, bindings = [], {}
    for report_name, pin, count in [("native-coalition-contextual-holdout",CONTEXT,6),
                                    ("native-scaled-fixed-controls",FIXED,4)]:
        report = pinned(directory/(report_name+".json"),pin)
        manifest = report["manifest"]
        manifest_pin = digest((json.dumps(manifest,ensure_ascii=False,separators=(",",":"))+"\n").encode())
        need(manifest["repository"] == "tc39/test262" and manifest["revision"] == TEST262
             and report["manifestSha256"] == manifest_pin, "Wrong population or manifest")
        by_sha = {c["sourceSha256"]:c for c in manifest["cases"]}
        need(len(by_sha) == len(manifest["cases"]), "Repeated source in original manifest")
        selected = []
        if pin == CONTEXT:
            measured = report["comparison"]
            need(measured["manifestSha256"] == manifest_pin and measured["modelCalls"] == 0, "Incomplete contextual report")
            bindings[pin] = {b:{"branch":b, "assessment":measured["assessmentSha256"],"originRevision":report["originRevision"],
                                "recording":"PAIRED_LOWER_TRACES_WITHOUT_JOURNAL_HEAD"} for b in BRANCHES}
            for row in report["rows"]:
                case = by_sha[row["sourceSha256"]]
                need((row["sourcePath"], row["group"], row["goal"]) == (case["path"],case["group"],case["goal"]), "Case mismatch")
                if case["group"] == group:
                    selected.append((case,row["exit"],{b:{"trace":row["forecast"][b]["traceSha256"],
                                    "prediction":row["forecast"][b]["prediction"]} for b in BRANCHES}))
        else:
            exe = report["execution"]
            need(exe["manifestSha256"] == manifest_pin and exe["modelCalls"] == 0, "Wrong upper study")
            bindings[pin] = exe["lower"]
            for first,second in zip(exe["checked"]["fixed"],exe["checked"]["fixedContextual"],strict=True):
                case = by_sha[first["sourceSha256"]]
                need(first["sourceSha256"] == second["sourceSha256"] and first["exit"] == second["exit"], "Unpaired controls")
                if case["group"] != group:
                    continue
                forecasts = {}
                for b,row in zip(BRANCHES,(first,second),strict=True):
                    lower, binding = row["lower"], bindings[pin][b]
                    need(row["policyKey"] is None and lower["branch"] == b and lower["sourceSha256"] == case["sourceSha256"]
                         and lower["policyKey"] == binding["policyKey"] and lower["owner"] == binding["owner"]
                         and lower["journalHeadSha256"] == binding["head"] and lower["evidenceSha256"] == binding["evidenceSha256"]
                         and lower["prediction"] == row["prediction"], "Unbound original delegate")
                    forecasts[b] = dict(trace=lower["traceSha256"],prediction=lower["prediction"],upperTrace=row["upperTraceSha256"])
                selected.append((case,first["exit"],forecasts))
        need(len(selected)==count, "Predeclared evaluation population changed")
        for case,exit_code,forecasts in selected:
            need(case["goal"]==assigned_goal and exit_code in (0,1) and all(p["prediction"] in ("0","1")
                 and re.fullmatch("[0-9a-f]{64}",p["trace"]) for p in forecasts.values()),"Incomplete outcome")
            results.append(dict(sha=case["sourceSha256"],size=case["bytes"],blob=case["gitBlobSha1"],path=case["path"],
                                recording=pin,recordedExit=exit_code,forecasts=forecasts,
                                **({"assignedGoal":"module"} if group=="esm-return" else {})))
    need(len(set(r["sha"] for r in results))==10, "Overlapping source cohorts")
    return dict(protocol=protocol,test262=TEST262,bindings=bindings,rows=results)


def prepare(cache, fetch, inventory):
    need(digest((HERE/"export-feature-protocol.md").read_bytes()) == PROTOCOL and inventory["protocol"]==PROTOCOL,
         "Feature protocol drift")
    training = pinned(DIR/(TRAINING+".json"),TRAINING)
    natural = pinned(DIR/(NATURAL+".jsonld"),NATURAL)["cohort"]["audit"]
    warm,adapt,old,truth,bindings=inputs(training,cache,fetch)
    original = {r["origin"] for r in training["rows"]} | set(truth)
    primary = []
    for item,row in zip(warm+adapt,training["rows"],strict=True):
        item["source"] = testcase(row,cache,False).decode("utf8")
    for item,row in zip(old,natural,strict=True):
        item["source"] = source_bytes(row,cache,False).decode("utf8")
    node = shutil.which("node")
    for r in inventory["rows"]:
        need(r["sha"] not in original and r["sha"] not in truth, "Holdout overlaps previous data")
        raw = testcase({**r,"origin":r["sha"],"originSize":r["size"],"originBlob":r["blob"],"inside":0},cache,fetch)
        truth[r["sha"]] = {g:evaluate(node,raw,g) for g in ("commonjs","module")}
        need(truth[r["sha"]]["commonjs"]==(r["recordedExit"]==0),"Historical CommonJS oracle did not reproduce")
        primary.append(dict(sha=r["sha"],source=raw.decode("utf8"),recording=r["recording"],forecasts=r["forecasts"]))
    rows = warm+adapt+primary+old
    features=json.loads(subprocess.check_output([node,HERE/"export-function-feature.mjs"],
                        input=dumps([r["source"] for r in rows]),timeout=30))
    for item,f in zip(rows,features,strict=True):
        need(f["exportInCjs"]==1 and item.get("inside",f["inside"]) == f["inside"],"Old feature or input condition differs")
        item.update(inside=f["inside"],directFunction=f["directFunction"])
    return warm,adapt,primary,old,truth,{**bindings,**inventory["bindings"]}


if __name__ == "__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive_dir",type=Path)
    sys.stdout.buffer.write(dumps(extract(cli.parse_args().archive_dir)))
