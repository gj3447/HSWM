"""Reproduce syntax labels and the equal-budget policy paths; verify optional raw native stores."""
import argparse
import copy
import json
from pathlib import Path
import subprocess
import tempfile

from check_syntax_adaptation import verify_successor, verify_trace
from matched_feedback import DIR, INVENTORY, MODES, compare, pinned, prepare, validate_runs
from matched_feedback_bundle import BUNDLE, PIN, ROOT, project
from syntax_goal import need


def verify(data, splits):
    warm,fit,primary,previous,truth,_=splits
    runs={(r["arm"],r["phase"]):r for r in data["runs"]}
    need(len(runs)==len(data["runs"])==5,"Missing or repeated worker")
    validate_runs(runs,warm,fit,primary+previous,truth)
    slots=[s for run in runs.values() if run["phase"]=="fit" for row in run["rows"] for s in row["slots"]]
    need(len(slots)==len({s["executionId"] for s in slots})==len({s["upperTrace"] for s in slots})==64,
         "Training execution reused across study arms")
    summaries,verdict=compare(runs,primary,previous,truth)
    need(data["contrasts"]==summaries and data["criterion"]["pass"]==verdict,"Wrong paired decision")
    expected=[{"sha":r["sha"],"cohort":group,"inside":r["inside"],"exportFunction":r["directFunction"],"recording":r["recording"],
               **truth[r["sha"]],**({"bias":r["forecasts"]["bias"]["prediction"]=="1"} if group in ("primary","previous-node") else {})}
              for group,rows in (("warm",warm),("fit",fit),("primary",primary),("previous-node",previous)) for r in rows]
    need(data["inputs"]==expected and data["syntaxChecks"]==len(expected)*2 and data["matchedFitExecutions"]==64 and
         data["auditExecutions"]==50 and data["admissions"]==40 and data["modelCalls"]==data["sharedWrites"]==0,
         "Inputs or budgets differ")


def check_private(data,root,splits):
    samples={r["sha"]:r for group in splits[:4] for r in group}
    parents,children=set(),set()
    for run in data["runs"]:
        arm,phase=run["arm"],run["phase"]
        saved=json.loads((root/(arm+"-"+phase+".json")).read_bytes())
        children.add(saved.pop("pid")); parents.add(saved.pop("parentPid"))
        need(saved=={k:v for k,v in run.items() if k not in ("@id","@type","arm")},"Raw worker mismatch")
        def read(pin):
            return pinned(root/arm/"objects"/pin,pin)
        for h in run["rows"]:
            if phase!="fit":
                chosen,event,policy=verify_trace(read,h)
                if phase=="warm":verify_successor(read,h,chosen,event,policy)
                continue
            policy=read(h["policy"])
            expected=copy.deepcopy(policy); expected["feedbackSha256"]=h["feedback"]
            feedback=read(h["feedback"]); observation=read(h["measurement"])
            need(feedback["contract"]=="hswm-matched-activation-feedback/v1" and feedback["mode"]==arm
                 and feedback["parentContent"]["sha256"]==h["policy"] and feedback["observation"]["sha256"]==h["measurement"] and
                 feedback["planSha256"]==observation["planSha256"]==h["plan"] and
                 observation["output"]==str(int(h["observedPass"])) and observation["evaluator"]=="node:v24.20.0:--check:module",
                 "Measurement or parent mismatch")
            backend=None
            for i,s in enumerate(h["slots"]):
                trace=read(s["upperTrace"]); req=read(s["request"]); response=read(trace["responseContent"]["sha256"])
                wire=read(s["wireRequest"]); reply=read(s["wireResponse"])
                cfg={k:v for k,v in wire.items() if k!="messages"}
                stamped=req["assembly"]["selection"]
                payload=req["assembly"]["payload"]
                event=json.loads(payload["event"])
                original=samples[h["sha"]]
                need(stamped["policyContent"]["sha256"]==h["policy"] and stamped["policyKey"]==feedback["policyKey"]
                     and stamped["policyKey"]["revisionId"]==h["revision"] and stamped["matchedMode"]==arm
                     and stamped["slot"]==i+1 and stamped["firstTrace"]==(None if i==0 else h["slots"][0]["upperTrace"])
                     and stamped["naturalCandidateId"]==h["slots"][0]["branch"] and stamped["candidateId"]==s["branch"]
                     and stamped["features"]["values"]==h["values"] and stamped["features"]["eventSha256"]==observation["eventSha256"]
                     and event==dict(sourceSha256=h["sha"],goal="module",exportInCjs=1,exportInsideTemplate=original["inside"],
                                     directExportFunction=original["directFunction"],recording=original["recording"]),
                     "Selection or native event mismatch")
                need(trace["requestContent"]["sha256"]==s["request"] and trace["executionId"]==req["executionId"]==s["executionId"]
                     and trace["transport"]["request"]["sha256"]==s["wireRequest"] and trace["transport"]["response"]["sha256"]==s["wireResponse"]
                     and feedback[("first","second")[i]]["sha256"]==s["upperTrace"] and req["presentation"]=="execution_tail"
                     and wire["messages"]==[{"role":"user","content":req["prompt"]}] and json.loads(req["prompt"].split("\n")[1])==payload
                     and json.loads(reply["choices"][0]["message"]["content"])==response and response["prediction"]==trace["prediction"]==s["prediction"]
                     and response["uncertainty"]==trace["uncertainty"]=="recorded lower:"+s["lowerTrace"]
                     and feedback["observations"][i]==dict(executionId=s["executionId"],candidateId=s["branch"],prediction=s["prediction"],reward=s["reward"]),
                     "Execution/response or feedback not bound to this slot")
                fixture=(cfg,trace["backendConfigurationSha256"])
                if backend is not None:need(backend==fixture,"Matched backend differs")
                backend=fixture
                candidate=next(a for a in expected["arms"] if a["candidateId"]==s["branch"])
                candidate["observations"]+=1
                for j,v in enumerate(h["values"]):
                    candidate["b"][j]+=v*s["reward"]
                    for k,w in enumerate(h["values"]):
                        candidate["a"][j][k]+=v*w
            need(expected==read(h["successor"]),"Wrong numerical update or lost feedback at successor")
    need(len(parents)==1 and len(children)==5 and parents.isdisjoint(children),"Missing worker witnesses")


def graph_check(data):
    need(json.loads((ROOT/BUNDLE).read_bytes())==project(),"Projection mismatch")
    def query(q):
        r=json.loads(subprocess.check_output([ROOT/"src/hswm/effect-runtime/bin/hswm-workspace","query","w-syntax",q,"--checkout",ROOT],timeout=90))
        return [{k:v["value"] for k,v in row.items()} for row in r["result"]]
    observed=query("matched-effects")
    expected={(c["cohort"],c["goal"],c["control"]):tuple(c[k] for k in ("cases","treatmentCorrect","controlCorrect","gained","lost")) for c in data["contrasts"]}
    need(len(observed)==len(expected)==16 and {(r["cohort"],r["goal"],r["control"]):tuple(int(r[k]) for k in
         ("cases","complementCorrect","controlCorrect","gained","lost")) for r in observed}==expected,"Incorrect paired query")
    slots=query("matched-learning")
    expected_slots={(run["arm"],r["revision"],i):(r["sha"],s["branch"],s["reward"],s["executionId"],s["upperTrace"],s["lowerTrace"],
                    r["measurement"],r["feedback"],r["policy"],r["successor"])
                    for run in data["runs"] if run["phase"]=="fit" for r in run["rows"] for i,s in enumerate(r["slots"],1)}
    need(len(slots)==64 and {(r["arm"],int(r["revision"]),int(r["slot"])):(r["source"],r["branch"],int(r["reward"]),r["execution"],r["trace"],
         r["lowerTrace"],r["oracle"],r["feedback"],r["prior"],r["next"]) for r in slots}==expected_slots,"Slot/lineage mismatch")
    gate,=query("matched-decision")
    need((gate["verdict"]=="PROCEED")==data["criterion"]["pass"] and gate["cases"]=="10","Wrong graph verdict")

    # Exercise the standard graph constraints themselves on otherwise identical projections.
    graph=project()
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/"graph.json"
        for change in ("reused-id","wrong-reward","wrong-parent"):
            altered=copy.deepcopy(graph)
            nodes={n["uid"]:n["properties"] for n in altered["nodes"]}
            links=altered["relations"]
            batch=next(k for k,v in nodes.items() if v["standard_graph_role"]=="MATCHED_BATCH")
            pair=[nodes[e["to_uid"]] for e in links if e["from_uid"]==batch and e["type"]=="HAS_MATCHED_SLOT"]
            if change=="reused-id":pair[1]["execution_id"]=pair[0]["execution_id"]
            elif change=="wrong-reward":pair[0]["reward"]^=1
            else:nodes[batch]["prior_digest"]="0"*64
            path.write_text(json.dumps(altered))
            result=subprocess.run([ROOT/"src/hswm/effect-runtime/bin/hswm-kg-bundle","validate","--source",
                "matched="+str(path),"--profile","v2","--shapes",ROOT/"ontology/queries/hswm_w_syntax_2026-12-09/matched-shapes.ttl"],
                timeout=60,capture_output=True,check=False)
            need(result.returncode==1 and not json.loads(result.stdout)["conforms"],"SHACL accepted "+change)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--fetch",action="store_true")
    p.add_argument("--stores",type=Path)
    a=p.parse_args()
    data=pinned(DIR/(PIN+".jsonld"),PIN)
    splits=prepare(a.cache,a.fetch,pinned(DIR/(INVENTORY+".json"),INVENTORY))
    verify(data,splits)
    for mutation in ("reuse","switch","reward","parent","bias"):
        bad=copy.deepcopy(data)
        batch=next(r for r in bad["runs"] if r["arm"]=="complement" and r["phase"]=="fit")["rows"][0]
        if mutation=="reuse":batch["slots"][1]["executionId"]=batch["slots"][0]["executionId"]
        elif mutation=="switch":batch["slots"][1]["branch"]=batch["slots"][0]["branch"]
        elif mutation=="reward":batch["slots"][0]["reward"] ^= 1
        elif mutation=="parent":batch["policy"]="0"*64
        else:next(c for c in bad["contrasts"] if c["control"]=="bias")["controlCorrect"]+=1
        try:verify(bad,splits)
        except ValueError:continue
        raise ValueError("Accepted mutation "+mutation)
    if a.stores:check_private(data,a.stores,splits)
    graph_check(data)
    print("검증 통과 · 학습 실행 64개, 공통 초기 포함 반영 40건, 평가 50건, 대조 16개, 영수증 오류 5종·SHACL 오류 3종 거부")
