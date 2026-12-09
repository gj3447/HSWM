"""Run the preregistered, four-cell upper-W feature intervention in isolated native stores."""
import argparse
import json
import math
from pathlib import Path

from export_feature_data import CONTEXT, DIR, FIXED, HERE, NATURAL, PROTOCOL, TRAINING, prepare, pinned
from syntax_adaptation import checked_rows, copy_partition, worker
from syntax_goal import digest, dumps, need

INVENTORY = "f1239e91bff55b93257eff2483d5b74cb171895725348bde103758e1d46f1b7a"
NS = "urn:hswm:export-function:v1:"
BRANCHES = ("bias","contextual")


def solve(matrix, rhs):
    """Partial-pivot elimination, independent of the native Cholesky implementation."""
    a = [[float(v) for v in row]+[float(y)] for row,y in zip(matrix,rhs,strict=True)]
    for k in range(len(a)):
        pivot = max(range(k,len(a)), key=lambda i:abs(a[i][k]))
        a[pivot],a[k] = a[k],a[pivot]
        scale = a[k][k]
        need(abs(scale)>1e-12,"Singular ridge matrix")
        a[k] = [v/scale for v in a[k]]
        for i in range(len(a)):
            if i != k:
                scale = a[i][k]
                a[i] = [v-scale*w for v,w in zip(a[i],a[k],strict=True)]
    return [row[-1] for row in a]


def trace_scores(training_runs, audit_run, samples):
    stats = {b:([[int(i==j) for j in range(4)] for i in range(4)],[0]*4) for b in BRANCHES}
    for run in [*training_runs, audit_run]:
        exploring = run["phase"] != "audit"
        for row in run["rows"]:
            sample = samples[row["sha"]]
            bit = sample["directFunction"] if run["visible"] else 0
            x = [1,1,sample["inside"],bit]
            need(row["values"]==x and row["measuredFunction"]==sample["directFunction"],"Unverified or leaking feature")
            scores = {}
            for branch,(a,b) in stats.items():
                mean = sum(v*w for v,w in zip(x,solve(a,b),strict=True))
                variance = sum(v*w for v,w in zip(x,solve(a,x),strict=True))
                scores[branch] = mean + (math.sqrt(variance) if exploring else 0)
            recorded = {s["candidateId"]:s["score"] for s in row["scores"]}
            need(list(recorded)==list(BRANCHES) and all(math.isclose(recorded[b],scores[b],rel_tol=1e-10,abs_tol=1e-10)
                 for b in BRANCHES) and scores[row["branch"]] >= max(scores.values())-1e-10,
                 "Native scores do not follow the consumed feedback and features")
            if exploring:
                a,b = stats[row["branch"]]
                for i,v in enumerate(x):
                    b[i]+=v*row["reward"]
                    for j,w in enumerate(x):
                        a[i][j]+=v*w


def score(primary, previous, truth, audits):
    groups = {"primary":[r["sha"] for r in primary], "context-holdout":[r["sha"] for r in primary if r["recording"]==CONTEXT],
              "fixed-holdout":[r["sha"] for r in primary if r["recording"]==FIXED], "previous-node":[r["sha"] for r in previous]}
    scores, pairs = [], []
    for cohort,hashes in groups.items():
        for goal in ("module","commonjs"):
            correct = {}
            for cell,run in audits.items():
                outcomes = {r["sha"]:(r["prediction"]=="1")==truth[r["sha"]][goal] for r in run["rows"] if r["sha"] in hashes}
                need(set(outcomes)==set(hashes),"Incomplete paired cells")
                correct[cell]=outcomes
                scores.append({"@id":NS+cohort+"-"+goal+"-"+cell,"@type":"Score","cohort":cohort,"goal":goal,"cell":cell,
                               "correct":sum(outcomes.values()),"cases":len(hashes)})
            for treatment,control in (("11","00"),("10","00"),("01","00"),("11","01"),("11","10")):
                gains = sorted(h for h in hashes if correct[treatment][h] and not correct[control][h])
                losses = sorted(h for h in hashes if correct[control][h] and not correct[treatment][h])
                pairs.append({"@id":NS+cohort+"-"+goal+"-"+treatment+"-vs-"+control,"@type":"Contrast",
                              "cohort":cohort,"goal":goal,"treatment":treatment,"control":control,
                              "gains":gains,"losses":losses,"gained":len(gains),"lost":len(losses),"cases":len(hashes)})
    return scores,pairs


def study(stores,cache,fetch):
    need(not stores.exists(),"New store directory required")
    stores.mkdir(mode=0o700)
    inventory = pinned(DIR/(INVENTORY+".json"),INVENTORY)
    warm,adapt,primary,previous,truth,bindings=prepare(cache,fetch,inventory)
    samples={r["sha"]:r for r in warm+adapt+primary+previous}
    def invoke(phase,cell,path,rows,visible,start=None):
        goal = {"warm":"commonjs","fit":"module","audit":None}[phase]
        packet = [{**row,"observation":{"goal":goal,"pass":truth[row["sha"]][goal]}} for row in rows] if goal else rows
        run=worker(phase,path,packet,bindings,start,feature_visible=visible)
        checked_rows(run,rows,truth,goal)
        run.update(cell=cell,visible=visible)
        (stores/(phase+"-"+cell+".json")).write_bytes(dumps(run))
        return run
    base=stores/"base"
    base.mkdir()
    origin=invoke("warm","base",base,warm,False)
    need(origin["end"]["revision"]==8 and origin["end"]["visits"]==[4,4],"r8 did not reproduce the warmup")
    fits, audits = {}, {}
    for arm,visible in (("0",False),("1",True)):
        path=stores/("fit-"+arm)
        copy_partition(base,path)
        fit=invoke("fit",arm,path,adapt,visible,origin["end"])
        need(fit["end"]["revision"]==24,"Lost an admission")
        fits[arm]=fit
    for key in ("00","01","10","11"):
        fit=fits[key[0]]
        audit=invoke("audit",key,stores/("fit-"+key[0]),primary+previous,key[1]=="1",fit["end"])
        trace_scores([origin,fit],audit,samples)
        audits[key]=audit
    all_runs = [origin,*fits.values(),*audits.values()]
    need(len({run["pid"] for run in all_runs})==7,"Fresh process witnesses missing")
    scores,pairs=score(primary,previous,truth,audits)
    gate=next(r for r in pairs if (r["cohort"],r["goal"],r["treatment"],r["control"])==("primary","module","11","00"))
    groups={r["sha"]:("warm" if i<8 else "fit" if i<24 else "primary" if i<34 else "previous-node")
            for i,r in enumerate(warm+adapt+primary+previous)}
    public=[{"@id":NS+r["phase"]+"-"+r["cell"],"@type":"NativeRun",
             **{k:v for k,v in r.items() if k not in ("pid","parentPid","rows")},
             "rows":[{**row,"ordinal":i+1} for i,row in enumerate(r["rows"])]} for r in all_runs]
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#"},"@id":NS+"trial","@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+p} for p in (PROTOCOL,INVENTORY,TRAINING,NATURAL,CONTEXT,FIXED)],
            "newModelCalls":0,"sharedWrites":0,"isolatedLearningAdmissions":40,"freshAuditReads":100,"syntaxChecks":98,
            "processWitness":"SPAWNED_PID_AND_PARENT_MATCH","nodeVersion":"v24.20.0","typescript":"5.9.3",
            "inputs":[{"@id":NS+"case-"+sha,"@type":"Input","sha":sha,"cohort":groups[sha],"inside":r["inside"],
                       "directFunction":r["directFunction"],"recording":r["recording"],**truth[sha]} for sha,r in samples.items()],
            "workers":public,"scores":scores,"contrasts":pairs,
            "criterion":{"@id":NS+"gate","declaredJudge":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},
                         "compares":{"@id":gate["@id"]},"pass":gate["gained"]>=1 and gate["lost"]==0},
            "sources":{name:digest((HERE/name).read_bytes()) for name in ("export_feature.py","export_feature_data.py",
                       "export-function-feature.mjs","syntax_adaptation.py","syntax_adaptation_data.py","syntax-adaptation-worker.mjs","syntax_goal.py")}}


if __name__ == "__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cache",type=Path,required=True)
    cli.add_argument("--stores",type=Path,required=True)
    cli.add_argument("--fetch",action="store_true")
    args=cli.parse_args()
    print(dumps(study(args.stores,args.cache,args.fetch)).decode(),end="")
