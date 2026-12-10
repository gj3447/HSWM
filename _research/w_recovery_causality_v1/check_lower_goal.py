"""Independently check source, reconstruction, native finite tables, cohort contrasts and the public graph."""
import argparse
import copy
import json
from pathlib import Path
import subprocess
import tempfile

from lower_goal import BRANCHES, GOALS, MODES, ROOT, inputs, pinned

from lower_goal_bundle import BUNDLE, DIR, PIN, project
from lower_goal_results import CUBE, GATES, proof_for_training, score
from syntax_goal import digest, evaluate, need


def js_hash(value):
    return digest(json.dumps(value,ensure_ascii=False,separators=(",",":")).encode())


def measures(cases, raw):
    # Independent application of the three original JavaScript patterns; no parser diagnostics in a forecast.
    lexical = json.loads(subprocess.check_output(["node","-e",r"""
      const texts=JSON.parse(require("node:fs").readFileSync(0,"utf8"))
      console.log(JSON.stringify(texts.map(s=>[/^\s*export\s/mu,/^\s*import\s/mu,/^\s*return\s/mu].map(r=>r.test(s)))))
    """],input=json.dumps([raw[c["sha"]].decode("utf8") for c in cases]).encode(),timeout=15))
    return {c["sha"]:(flags,{g:evaluate("node",raw[c["sha"]],g) for g in GOALS}) for c,flags in zip(cases,lexical,strict=True)}


def reconcile(data,cases,observed):
    original={r["sha"]:r for r in cases}
    need(len(original)==len(data["inputs"])==20,"Wrong population size")
    for file in data["inputs"]:
        r=original[file["sha"]]
        need((r["group"],r["recording"],r["goal"],r["path"])==(file["group"],file["recording"],file["assigned"],file["path"])
             and all(observed[r["sha"]][1][g]==file[g] for g in GOALS),"Wrong file, goal or observed outcome")
    need({c["sha"] for c in data["inputs"]}==set(original),"Duplicate or excluded file")
    identities=set();traces=set()
    for row in data["reads"]:
        sha,mode,goal,b=(row[k] for k in ("sha","mode","goal","branch"));r=original[sha]
        need(mode in MODES and goal in GOALS and b in BRANCHES and row["chosen"] in ("ab","ac","bc"),"Unknown read configuration")
        condition=(r["goal"] if mode=="assigned" else goal)=="commonjs"
        e,i,ret=observed[sha][0]
        gates=[int(e and condition),int(i and condition),int(ret and not condition)]
        event=dict(sourceSha256=sha,requestedGoal=goal,assignedGoal=r["goal"],**dict(zip(GATES,gates,strict=True)))
        wire_event=json.dumps(event,ensure_ascii=False,separators=(",",":"))
        info=data["policies"][b]
        need([row[k] for k in GATES]==gates and row["event"]==js_hash(wire_event),"Wrong goal or gate values")
        need(row["prediction"]==(not any(gates["abc".index(t)] for t in row["chosen"])),"Selected finite clauses disagree")
        need(row["policy"]==info["contentSha256"] and row["head"]==info["head"] and info["policyKey"]["revisionId"]==1
             and info["armObservations"]==[12,12,12] and row["archivedLowerTrace"]==r["forecasts"][b]["trace"],"Foreign lower policy or source")
        need(row["trace"] not in traces and row["execution"] not in identities,"Reused trace or execution")
        traces.add(row["trace"]);identities.add(row["execution"])
        if mode=="assigned" or goal==r["goal"]:
            need(row["prediction"]==(r["forecasts"][b]["prediction"]=="1"),"Assigned-goal reproduction failed")
    need(len(identities)==len(set((r["sha"],r["mode"],r["goal"],r["branch"]) for r in data["reads"]))==160,"Missing or mixed condition")
    training=data["training"]
    need(len(training)==len({r["sha"] for r in training})==12 and not ({r["sha"] for r in training}&set(original)) and
         len({pin for r in training for pin in r["traces"].values()})==96 and all(set(r["traces"])==set(CUBE) for r in training),
         "Duplicate training trace or overlapping partition")
    scores,contrasts,gate=score(data["inputs"],data["reads"])
    need((scores,contrasts)==(data["scores"],data["contrasts"]) and all(gate[k]==data["criterion"][k] for k in gate),
         "Wrong signed contrast or decision")
    need((data["trainingExecutions"],data["lowerLearningAdmissions"],data["freshLowerReads"],data["assessmentChecks"],
          data["modelCalls"],data["sharedWrites"])==(96,2,160,40,0,0),"Scope differs")


def raw_check(data,handoff):
    actors=json.loads((handoff/"actors.json").read_bytes())
    need(digest((handoff/"lower-worker.mjs").read_bytes())==actors["workerSha256"]==data["workerSha256"],"Worker bytes differ")
    reads={(r["mode"],r["goal"],r["branch"],r["sha"]):r for r in data["reads"]};pids=set();parents=set()
    physical={}
    for file in (handoff/"journals"/"coalition-files").glob("train-*"):
        if file.suffix in (".mjs",".cjs"):
            raw=file.read_bytes()
            physical[digest(raw)]=evaluate("node",raw,"module" if file.suffix==".mjs" else "commonjs")
    need(len(physical)==12 and all(physical.get(r["sha"])==(r["exit"]==0) and r["sha"] in physical for r in data["training"]),
         "Historical training sources or actual syntax exits differ")
    for b in BRANCHES:
        info=actors["lower"][b];root=handoff/"journals"/info["directory"];read=lambda h:pinned(root/"objects"/h,h)
        policy_sha=data["policies"][b]["contentSha256"]
        commit=pinned(root/"journal-objects"/info["head"],info["head"])
        binding=next(w for w in commit["writeBindings"] if w["key"]==info["policyKey"])
        need(binding["payload"]["sha256"]==policy_sha and info["policyKey"] in commit["receipt"]["writeSet"],"Policy not committed at reopened head")
        policy=read(policy_sha)
        need(proof_for_training(read,info,policy)==data["training"],"Training records or W statistics differ")
        for mode in MODES:
            for goal in GOALS:
                report=json.loads((handoff/(mode+"-"+goal+"-"+b+".json")).read_bytes());pids.add(report["pid"]);parents.add(report["parentPid"])
                need(len(report["rows"])==20,"Partial reopened worker")
                for row in report["rows"]:
                    src=row["sourceSha256"];pub=reads[mode,goal,b,src]
                    t=read(pub["trace"]);req=read(pub["request"]);response=read(pub["response"]);wire=read(pub["wire"]);reply=read(pub["wireReply"])
                    need(row["processId"]==report["pid"] and row["exit"] is None and row["traceSha256"]==pub["trace"] and
                         row["eventSha256"]==pub["event"] and row["journalHeadSha256"]==pub["head"] and row["policyKey"]==info["policyKey"] and
                         row["policySha256"]==policy_sha and row["evidenceSha256"]==info["evidenceSha256"],"Reopening or branch differs")
                    need(t["executionId"]==req["executionId"]==pub["execution"] and t["requestContent"]["sha256"]==pub["request"]
                         and t["responseContent"]["sha256"]==pub["response"] and t["transport"]["request"]["sha256"]==pub["wire"]
                         and t["transport"]["response"]["sha256"]==pub["wireReply"] and t["verification"]["status"]=="SATISFIED"
                         and t["planSha256"]==pub["plan"] and t["selectionSha256"]==row["selectionSha256"],"Trace links differ")
                    sel=req["assembly"]["selection"];payload=req["assembly"]["payload"];event=json.loads(payload["event"])
                    need(js_hash(payload["event"])==pub["event"] and event["sourceSha256"]==src and event["requestedGoal"]==goal and
                         sel["policyKey"]==info["policyKey"] and sel["policyContent"]["sha256"]==policy_sha and sel["candidateId"]==pub["chosen"] and
                         sel["features"]["values"]==[1]+[event[f] for f in policy["config"]["featureNames"][1:]],"Policy or event differs")
                    lines=req["prompt"].split("\n"); frames=json.loads(lines[1])["frames"]; guards=req["verification"]["rules"]
                    need(json.loads(lines[3])==req["verification"] and len(frames)==len(guards)==len(payload["frames"])==3 and
                         wire["messages"][0]["content"]==req["prompt"] and json.loads(reply["choices"][0]["message"]["content"])==response,
                         "Wire, finite frames or guards differ")
                    allowed=["1","0"]
                    for frame,guard,srcframe in zip(frames,guards,payload["frames"],strict=True):
                        need(guard["relationKey"]==srcframe["relation"]["key"],"Guard bound to wrong relation")
                        fields={i["variable"]:str(event[i["eventField"]]) for i in guard["inputs"]}
                        table=frame["table"]
                        allowed=[candidate for candidate in allowed if [candidate if c["id"]==guard["outputVariable"] else fields[c["id"]]
                                 for c in table["columns"]] in table["allowedRows"]]
                    need(allowed and allowed[0]==row["prediction"]==response["prediction"]==t["prediction"]==str(int(pub["prediction"])),
                         "Prediction differs from the actual native tables and observed response")
    need(len(pids)==8 and len(parents)==1 and not pids&parents,"Missing independent worker identity")


def graph_check(data):
    need(json.loads((ROOT/BUNDLE).read_bytes())==project(),"Native graph differs")
    def query(q):
        r=json.loads(subprocess.check_output([ROOT/"src/hswm/effect-runtime/bin/hswm-workspace","query","w-syntax",q,"--checkout",ROOT],timeout=90))
        return [{k:v["value"] for k,v in row.items()} for row in r["result"]]
    scores={(r["cohort"],r["mode"],r["rule"]):r for r in data["scores"]}
    for kind,alias in (("actual","lower-goal-effects"),("available","lower-goal-coverage")):
        rows=query(alias)
        expected={(r["cohort"],r["rule"]):r for r in data["contrasts"] if (r["rule"]=="available")== (kind=="available")}
        need(len(rows)==len(expected),"Incorrect number of contrasts")
        for r in rows:
            key=r["cohort"],r.get("branch","available");c=expected.pop(key)
            a,b=[scores[key[0],m,key[1]] for m in MODES]
            need([int(r[k]) for k in ("cases","assignedBoth","requestedBoth","gained","lost")]==
                 [a["cases"],a["both"],b["both"],c["gained"],c["lost"]],"Workspace contrast differs")
            if kind=="actual":need([int(r["requestedCjs"]),int(r["requestedModule"])]==[b["commonjs"],b["module"]],"Goal scores differ")
    reads={(r["sha"],r["mode"],r["branch"],r["goal"]):r for r in data["reads"]}
    actual=query("lower-goal-reads")
    need(len(actual)==80 and len({(r["sha"],r["mode"],r["branch"]) for r in actual})==80,"Missing read pairs")
    for r in actual:
        a,b=[reads[r["sha"],r["mode"],r["branch"],g] for g in GOALS]
        need(r["policy"]==a["policy"]==b["policy"] and r["head"]==a["head"]==b["head"] and r["revision"]=="1" and
             (r["cjsChoice"],r["esmChoice"],r["cjsTrace"],r["esmTrace"])==(a["chosen"],b["chosen"],a["trace"],b["trace"]),"Policy pair differs")
    gate,=query("lower-goal-decision");a=data["criterion"]
    need(gate["mechanism"]==("SUPPORTED" if a["mechanism"] else "HOLD") and gate["adoption"]==("PROCEED" if a["adopt"] else "HOLD"),"Wrong verdict")
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/"bundle.json"
        for field in ("policy_sha256","source_sha256","esm_trace"):
            bad=project();props=next(n["properties"] for n in bad["nodes"] if n["properties"]["standard_graph_role"]=="LOWER_GOAL_READ")
            props[field]=props["cjs_trace"] if field=="esm_trace" else "0"*64
            path.write_text(json.dumps(bad))
            r=subprocess.run([ROOT/"src/hswm/effect-runtime/bin/hswm-kg-bundle","validate","--source","lower="+str(path),"--profile","v2",
                "--shapes",ROOT/"ontology/queries/hswm_w_syntax_2026-12-09/lower-goal-shapes.ttl"],capture_output=True,timeout=60)
            need(r.returncode==1 and not json.loads(r.stdout)["conforms"],"SHACL accepted "+field)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--cache",type=Path,required=True);p.add_argument("--fetch",action="store_true")
    p.add_argument("--handoff",type=Path);a=p.parse_args()
    d=pinned(DIR/(PIN+".jsonld"),PIN)
    cases,raw=inputs(a.cache,a.fetch);measure=measures(cases,raw)
    reconcile(d,cases,measure)
    for name in ("mode","response","receipt","label","decision"):
        bad=copy.deepcopy(d)
        if name=="mode":bad["reads"][0]["mode"]="requested"
        elif name=="response":bad["reads"][0]["prediction"]=not bad["reads"][0]["prediction"]
        elif name=="receipt":bad["reads"][0]["trace"]=bad["reads"][1]["trace"]
        elif name=="label":bad["inputs"][0]["module"]=not bad["inputs"][0]["module"]
        else:bad["criterion"]["adopt"]=not bad["criterion"]["adopt"]
        try:reconcile(bad,cases,measure)
        except ValueError:continue
        raise ValueError("Accepted mutation: "+name)
    if a.handoff:raw_check(d,a.handoff)
    graph_check(d)
    print("하위 학습 96회·정책 2개, 평가 160회·구문 검사 40회, 짝대조 24개 검증. 영수증 오류 5종·SHACL 오류 3종 거부.")
