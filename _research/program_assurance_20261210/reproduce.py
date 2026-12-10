"""Run the pinned program-assurance contract on checked-in reviews and evidence from Git."""
import argparse
import copy
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ASSESSED = "93ba7786df87da226103789a9153e78a2e4fabf6"
ASSESSOR = "ca1837425dbc8271c1f53cede081eaab0d6ad818"


def git(repo, *args):
    return subprocess.check_output(["git", "-C", repo, *args])


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def check(ok, detail):
    if not ok:
        raise ValueError(detail)


def witness(study, selection, audit, criteria_pin):
    """Join only the same native trial, exact trained actions, and recorded-control replay."""
    check(study["criterion_sha256"] == criteria_pin and study["process_evidence"] == "MATCHED_PARENT_AND_CHILD",
          "wrong criterion or child-process witness")
    train = [e for e in study["episodes"] if e["mode"] == "TRAIN"]
    check(len(train) == len(study["updates"]) == len(selection["updates"]) == 2, "missing two training transitions")
    parent = study["updates"][0]["prior_sha256"]
    for i, (ep, u, restored) in enumerate(zip(train,study["updates"],selection["updates"],strict=True)):
        hop, = ep["hops"]
        check(ep["arm"] == "trained" and u["case_id"] == ep["case_id"] == restored["caseId"]
              and ep["state_after"] == ep["state_before"] + 1
              and (u["prior"], u["successor"]) == (i,i+1)
              and u["trace_sha256"] == restored["traceSha256"] == hop["trace_sha256"]
              and hop["policy_uid"] == u["policy_uid"] == "policy:root"
              and parent == hop["policy_sha256"] == u["prior_sha256"] == restored["prior"]
              and u["successor_sha256"] == restored["successor"]
              and u["outcome_sha256"] == restored["outcomeSha256"]
              and u["reward"] == restored["reward"] == 0, "training trace, feedback or revision differs")
        parent = u["successor_sha256"]
    reused, = study["reuse"]["reusedPolicies"]
    check(study["reuse"]["successorReads"] == 3 and reused["sha256"] == parent
          and reused["key"]["revisionId"] == 2 and reused["key"]["atomUid"] == "policy:root", "wrong reused W")
    cases = [e for e in study["episodes"] if e["mode"] == "AUDIT" and e["arm"] == "trained"]
    replay, = [r for r in audit["@graph"] if r["kind"] == "replay"]
    check(len(cases) == len(replay["rows"]) == 3 and len({e["case_id"] for e in cases}) == 3
          and replay["freshModelCalls"] == 0 and replay["decision"] == "OFFLINE_NO_FRESH_PAIRED_RESULT", "wrong replay cohort")
    for ep in cases:
        hop, = ep["hops"]
        row, = [x for x in replay["rows"] if x["caseId"] == ep["case_id"]]
        read, = row["reads"]
        choice, = [x for x in selection["selections"] if x["caseId"] == row["caseId"] and x["arm"] == "trained" and x["mode"] == "EXPLOIT"]
        check(row["entryMode"] == read["mode"] == "EXPLOIT" and hop["revision"] == 2
              and parent == hop["policy_sha256"] == choice["policySha256"] == read["policySha256"]
              and read["candidate"] == hop["operator"] == choice["candidate"]
              and choice["originalTraceSha256"] == hop["trace_sha256"]
              and read["promptSha256"] == choice["promptSha256"]
              and read["requestSha256"] == choice["originalRequestSha256"] == hop["wire_request"]
              and read["responseSha256"] == hop["wire_response"]
              and row["qualified"] == ep["qualified"] and row["terminalStatus"] == ep["status"],
              "audit evidence belongs to another case, W, request or response")
    return {"trainingEvents":len(train),"admittedRevisions":[1,2],"finalPolicySha256":parent,
            "nextProcessReads":len(cases),"qualified":sum(e["qualified"] for e in cases),
            "recordedResponsesMatched":len(cases),"freshTreatmentResponses":0}


def run(likeness, out):
    review = json.loads((HERE / "review.json").read_bytes())
    check(review["subject"]["revision"] == ASSESSED, "wrong HSWM subject revision")
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        pkg, inputs = tmp/"assessor", tmp/"input"
        pkg.mkdir(); inputs.mkdir()
        archive = git(likeness,"archive",ASSESSOR,"--","src","package.json","package-lock.json","tsconfig.json","tools/program-assurance")
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(pkg,filter="data")
        deps = (likeness/"node_modules").resolve(strict=True)
        lock = json.loads((pkg/"package-lock.json").read_bytes())["packages"]
        for name in ("effect","typescript"):
            check(json.loads((deps/name/"package.json").read_bytes())["version"] == lock["node_modules/"+name]["version"],
                  "installed dependency differs: "+name)
        (pkg/"node_modules").symlink_to(deps,target_is_directory=True)
        subprocess.run([deps/".bin/tsc","-p",pkg/"tsconfig.json"],check=True)
        sources = {}
        for ev in review["evidence"]:
            path = Path(ev["path"])
            check(not path.is_absolute() and ".." not in path.parts and ev["originPath"] == str(path) and ev["originRevision"] == ASSESSED,
                  "unexpected artifact identity")
            raw = git(ROOT,"show",ASSESSED+":"+str(path))
            check(sha(raw) == ev["sha256"], "artifact differs: "+ev["id"])
            dest = inputs/path
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes(raw)
            sources[ev["id"]] = (ev,raw)
        def data(key):
            return json.loads(sources[key][1])
        history = data("coverage")
        historic = {item["id"]:item for item in history["obligations"]}
        for obligation in review["obligations"]:
            source = historic[obligation["id"]]
            check(obligation["originalStatusAsOf"] == history["as_of"] and json.loads(obligation["originalStatus"]) ==
                  {k:source[k] for k in ("design_status","formal_status","efficacy_status")}, "historical obligation changed")
        check({item["id"] for item in data("registry")["topics"]} == {item["id"] for item in review["topics"]}, "topic registry changed")
        trial, choices, audit = data("trial"), data("choice"), data("audit")
        check(choices["receiptSha256"] == sources["trial"][0]["sha256"] and choices["studySha256"] == trial["plan_sha256"]
              and all(r["sourceSelectionSha256"] == sources["choice"][0]["sha256"] for r in audit["@graph"]), "separate source cuts mixed")
        args = (trial, choices, audit, sources["criteria"][0]["sha256"])
        traced = witness(*args)
        for mutation in ("wrongParent", "wrongResponse", "scriptedAsReplay"):
            bad, sel, probe, criterion = copy.deepcopy(args)
            if mutation == "wrongParent": bad["updates"][1]["prior_sha256"] = "0"*64
            elif mutation == "wrongResponse": probe["@graph"][0]["rows"][0]["reads"][0]["responseSha256"] = "f"*64
            else:
                for r in probe["@graph"]:
                    r["kind"] = "scripted" if r["kind"] == "replay" else "replay"
            try: witness(bad, sel, probe, criterion)
            except ValueError: pass
            else: raise ValueError("accepted "+mutation)
        src = inputs/"review.json"; src.write_bytes((HERE/"review.json").read_bytes())
        def assess(op, *options):
            cmd = ["node",pkg/"dist/cli.js","program",op,src,*options]
            res = subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            check(res.returncode == 3, f"{op}: expected open-review exit 3, got {res.returncode}: {res.stderr.decode()}")
            return res.stdout
        report, graph, markdown = assess("assess"), assess("graph"), assess("assess","--format","markdown")
        doc, rdf = json.loads(report), json.loads(graph)
        qualified = subprocess.check_output([sys.executable,pkg/"tools/program-assurance/qualify.py"],
                     input=json.dumps({"graph":rdf,"expectedReport":doc}).encode())
        # Publish local output only once the bound source, evaluator and graph checks have all succeeded.
        out.mkdir(mode=0o700,parents=True,exist_ok=False)
        for name, raw in (("report.json",report),("graph.jsonld",graph),("report.md",markdown),("qualification.json",qualified)):
            (out/name).write_bytes(raw)
        return {"schema":"hswm-program-assurance-reproduction/v1","subject":ASSESSED,"assessor":ASSESSOR,
                "inputSha256":sha(src.read_bytes()),"reportSha256":sha(report),"graphSha256":sha(graph),
                "status":doc["status"],"coverage":doc["coverage"],"verifiedEvidenceFiles":doc["verifiedEvidenceFiles"],
                "theoremBindings":len(doc["theoremBindings"]),"kernelExecuted":doc["kernelExecutedByThisCommand"],
                "integrationState":doc["integration"]["state"],"sameStudyWitness":traced,
                "sourceJoinMutationsRejected":["wrongParent","wrongResponse","scriptedAsReplay"],
                "graphQualification":json.loads(qualified)}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--likeness",type=Path,required=True,help="HSWM_LIKENESS checkout containing the pinned Git revision and installed dependencies")
    p.add_argument("--out",type=Path,required=True,help="new local result directory")
    opts = p.parse_args()
    print(json.dumps(run(opts.likeness.resolve(),opts.out.resolve()),ensure_ascii=False,indent=2))
