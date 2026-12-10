"""Equal-budget feedback on repeated versus complementary delegate executions."""
import argparse
import json
import math
from pathlib import Path

from export_feature import BRANCHES, CONTEXT, DIR, INVENTORY, NATURAL, TRAINING, prepare, pinned, solve
from syntax_adaptation import checked_rows, copy_partition, worker
from syntax_goal import digest, dumps, need

HERE = Path(__file__).resolve().parent
PROTOCOL = "811d0d58fd97c0e94f6b78d37bc6073c99a74c106677f2d73a01e14902b2435b"
NS = "urn:hswm:matched-feedback:v1:"
MODES = ("repeat","complement")


def validate_runs(runs, warm, fit, evaluation, truth):
    base = runs["base","warm"]
    checked_rows(base,warm,truth,"commonjs")
    need(base["end"]["revision"]==8 and base["end"]["visits"]==[4,4],"Warmup did not reproduce")
    for mode in MODES:
        trained, audit = runs[mode,"fit"], runs[mode,"audit"]
        need(trained["start"]==base["end"] and audit["start"]==trained["end"],"Fork or reopening mismatch")
        checked_rows(audit,evaluation,truth)
        state={b:([[int(i==j) for j in range(4)] for i in range(4)],[0]*4) for b in BRANCHES}
        visited=dict.fromkeys(BRANCHES,0)
        def learn(branch, x, reward):
            visited[branch]+=1
            a,b=state[branch]
            for i,v in enumerate(x):
                b[i]+=reward*v
                for j,w in enumerate(x):
                    a[i][j]+=v*w
        parent=base["end"]["policySha256"]
        used_ids, used_traces=set(),set()
        for run, cases in ((base,warm),(trained,fit),(audit,evaluation)):
            for i,(row,case) in enumerate(zip(run["rows"],cases,strict=True)):
                x=[1,1,case["inside"],0 if run is base else case["directFunction"]]
                need(x==row["values"] and row["sha"]==case["sha"],"Feature or case mismatch")
                scores={}
                for branch,(a,b) in state.items():
                    scores[branch]=sum(v*w for v,w in zip(x,solve(a,b),strict=True))
                    if run is not audit:
                        scores[branch]+=math.sqrt(sum(v*w for v,w in zip(x,solve(a,x),strict=True)))
                recorded={s["candidateId"]:s["score"] for s in row["scores"]}
                first=row["slots"][0]["branch"] if run is trained else row["branch"]
                need(set(scores)==set(recorded) and all(math.isclose(scores[b],recorded[b],rel_tol=1e-10,abs_tol=1e-10)
                     for b in BRANCHES) and scores[first]>=max(scores.values())-1e-10,"Score not supported by actual rewards")
                if run is base:
                    learn(first,x,row["reward"])
                if run is not trained:
                    continue
                slots=row["slots"]
                need(row["revision"]==8+i and row["policy"]==parent and len(slots)==2 and row["oracle"]=="module"
                     and row["observedPass"]==truth[case["sha"]]["module"],"Unpaired event or parent")
                need((slots[0]["branch"]==slots[1]["branch"])==(mode=="repeat"),"Wrong second assignment")
                for s in slots:
                    b=s["branch"]; source=case["forecasts"][b]
                    need(s["upperTrace"] not in used_traces and s["executionId"] not in used_ids
                         and (s["prediction"],s["lowerTrace"])==(source["prediction"],source["trace"])
                         and s["reward"]==int((s["prediction"]=="1")==row["observedPass"]),"Repeated or unbound slot")
                    used_ids.add(s["executionId"]); used_traces.add(s["upperTrace"]); learn(b,x,s["reward"])
                parent=row["successor"]
        need((trained["end"]["revision"],trained["end"]["policySha256"],trained["end"]["visits"])==
             (24,parent,[visited[b] for b in BRANCHES]) and len(used_ids)==32 and sum(visited.values())==40,
             "Observation count or successor mismatch")


def compare(runs, primary, previous, truth):
    forecasts={arm:{r["sha"]:r["prediction"]=="1" for r in runs[arm,"audit"]["rows"]} for arm in MODES}
    forecasts["bias"]={r["sha"]:r["forecasts"]["bias"]["prediction"]=="1" for r in primary+previous}
    cohorts={"primary":primary,"previous-node":previous,"context-holdout":[r for r in primary if r["recording"]==CONTEXT],
             "fixed-holdout":[r for r in primary if r["recording"]!=CONTEXT]}
    comparisons=[]
    for group,rows in cohorts.items():
        for goal in ("module","commonjs"):
            for control in ("repeat","bias"):
                gains,losses,tc,cc=[],[],0,0
                for row in rows:
                    sha=row["sha"];expected=truth[sha][goal]
                    t=forecasts["complement"][sha]==expected; c=forecasts[control][sha]==expected
                    tc+=t; cc+=c
                    if t and not c: gains.append(sha)
                    if c and not t: losses.append(sha)
                comparisons.append({"@id":NS+group+"-"+goal+"-"+control,"@type":"Contrast","cohort":group,"goal":goal,
                    "treatment":"complement","control":control,"cases":len(rows),"treatmentCorrect":tc,"controlCorrect":cc,
                    "gained":len(gains),"lost":len(losses),"gains":sorted(gains),"losses":sorted(losses)})
    versus={r["control"]:r for r in comparisons if r["cohort"]=="primary" and r["goal"]=="module"}
    repeat,bias=versus["repeat"],versus["bias"]
    return comparisons, repeat["gained"]>=1 and repeat["lost"]==0 and bias["treatmentCorrect"]>bias["controlCorrect"]


def study(stores, cache, fetch):
    need(digest((HERE/"matched-feedback-protocol.md").read_bytes())==PROTOCOL,"Protocol drift")
    stores.mkdir(mode=0o700,exist_ok=False)
    warm,fit,primary,previous,truth,bindings=prepare(cache,fetch,pinned(DIR/(INVENTORY+".json"),INVENTORY))
    runs={}
    def invoke(stage, arm, directory, data, start=None):
        oracle={"warm":"commonjs","fit":"module","audit":None}[stage]
        packet=[{**r,"observation":{"goal":oracle,"pass":truth[r["sha"]][oracle]}} for r in data] if oracle else data
        run=worker(stage,directory,packet,bindings,start,feature_visible=stage!="warm",matched_mode=arm if stage=="fit" else None)
        (stores/(arm+"-"+stage+".json")).write_bytes(dumps(run))
        runs[arm,stage]=run
        return run["end"]
    base=stores/"base";base.mkdir()
    common=invoke("warm","base",base,warm)
    for mode in MODES:
        copy_partition(base,stores/mode)
        end=invoke("fit",mode,stores/mode,fit,common)
        invoke("audit",mode,stores/mode,primary+previous,end)
    need(len({r["pid"] for r in runs.values()})==5,"Missing fresh process")
    validate_runs(runs,warm,fit,primary+previous,truth)
    comparisons,passed=compare(runs,primary,previous,truth)
    def public_run(arm,phase,run):
        return {"@id":NS+arm+"-"+phase,"@type":"NativeRun","arm":arm,**{k:v for k,v in run.items() if k not in ("pid","parentPid")}}
    package=HERE.parents[1]/"src/hswm/effect-runtime"
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#"},"@id":NS+"experiment","@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+p} for p in (PROTOCOL,INVENTORY,TRAINING,NATURAL)],
            "modelCalls":0,"sharedWrites":0,"admissions":40,"matchedFitExecutions":64,"auditExecutions":50,"syntaxChecks":98,
            "nativePins":{name:digest((package/"dist"/name).read_bytes()) for name in
                          ("semantic-context-activation-domain.js","semantic-context-activation-runtime.js","semantic-context-runtime.js")},
            "inputPins":{p:digest((HERE/p).read_bytes()) for p in ("matched_feedback.py","syntax-adaptation-worker.mjs",
                         "syntax_adaptation.py","export_feature_data.py","export-function-feature.mjs")},
            "runs":[public_run(a,p,r) for (a,p),r in runs.items()],"contrasts":comparisons,
            "inputs":[{"sha":r["sha"],"cohort":g,"inside":r["inside"],"exportFunction":r["directFunction"],"recording":r["recording"],
                       **truth[r["sha"]],**({"bias":r["forecasts"]["bias"]["prediction"]=="1"} if g in ("primary","previous-node") else {})}
                      for g,data in (("warm",warm),("fit",fit),("primary",primary),("previous-node",previous)) for r in data],
            "criterion":{"declaredJudge":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},
                         "goal":"module","primarySize":10,"minimumGains":1,"maximumRegressions":0,"mustBeat":"bias","pass":passed}}


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--stores",type=Path,required=True)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--fetch",action="store_true")
    a=p.parse_args()
    print(dumps(study(a.stores,a.cache,a.fetch)).decode(),end="")
