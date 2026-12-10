"""Observe the effect of exposing an actual request goal to one persistent upper policy."""
import argparse
import json
import shutil
from collections import Counter
from pathlib import Path

from export_feature_data import CONTEXT, FIXED, evaluate, prepare, testcase
from matched_feedback import BRANCHES, DIR, HERE, INVENTORY, NATURAL, TRAINING, copy_partition, digest, dumps, need, pinned, worker

PROTOCOL = "a0a748b5f2bb0a931cb30d3ed5f13c44e26ee9742dca38594f5ddc4c2b2eebfd"
IMPORTS = "d7faf189c6ff5d9cd8d4f6623418452cb3c6cb03bf018da0ecc4cad4f4e0bf1d"
NS = "urn:hswm:goal-conditioning:v1:"
GOALS = ("commonjs","module")


def load_cases(cache, fetch):
    need(digest((HERE/"goal-conditioning-protocol.md").read_bytes())==PROTOCOL,"Protocol drift")
    warm,fit,exports,node,truth,bindings=prepare(cache,fetch,pinned(DIR/(INVENTORY+".json"),INVENTORY))
    inventory=pinned(DIR/(IMPORTS+".json"),IMPORTS)
    need(inventory["protocol"]==PROTOCOL and inventory["bindings"]=={p:bindings[p] for p in (CONTEXT,FIXED)},
         "Wrong original policy bindings")
    known=set(truth) | {r["origin"] for r in pinned(DIR/(TRAINING+".json"),TRAINING)["rows"]}
    imports=[]
    for row in inventory["rows"]:
        sha=row["sha"]
        need(sha not in known,"New upper cohort overlaps another source")
        known.add(sha)
        raw=testcase({**row,"origin":sha,"originSize":row["size"],"originBlob":row["blob"],"inside":0},cache,fetch)
        truth[sha]={g:evaluate(shutil.which("node"),raw,g) for g in GOALS}
        need((row["recordedExit"]==0)==truth[sha]["commonjs"],"Old import oracle did not reproduce")
        imports.append(dict(sha=sha,source=raw.decode("utf8"),recording=row["recording"],forecasts=row["forecasts"]))
    import subprocess
    cases=warm+fit+imports+exports+node
    bits=json.loads(subprocess.check_output(["node",HERE/"export-function-feature.mjs"],
                    input=dumps([r["source"] for r in cases]),timeout=30))
    for row,measured in zip(cases,bits,strict=True):
        need(all(row.get(k,v)==v for k,v in measured.items()),"Conflicting historic feature")
        row.update(measured)
    need(len(truth)==59 and len(imports)==10,"Incomplete cohort")
    return warm,fit,imports,exports,node,truth,bindings


def compare(runs,fit,groups,truth):
    # Only the training partition supplies the per-goal fixed delegate rule.
    calibrated={}
    for goal in GOALS:
        counts={b:sum((r["forecasts"][b]["prediction"]=="1")==truth[r["sha"]][goal] for r in fit) for b in BRANCHES}
        calibrated[goal]={"branch":max(BRANCHES,key=counts.get),"trainingCorrect":counts,"trainingCases":len(fit)}
    audits={a:{g:{r["sha"]:r["prediction"]=="1" for r in runs[a,g]["rows"]} for g in GOALS} for a in ("aware","masked")}
    scores=[];pairs=[]
    for name,cohort in groups.items():
        results={}
        for arm in ("aware","masked","goal-fixed","bias","contextual"):
            hits={}
            for row in cohort:
                sha=row["sha"]
                pred={g:audits[arm][g][sha] if arm in audits else
                      row["forecasts"][calibrated[g]["branch"] if arm=="goal-fixed" else arm]["prediction"]=="1" for g in GOALS}
                hits[sha]={g:pred[g]==truth[sha][g] for g in GOALS}
            results[arm]=hits
            changed=[r["sha"] for r in cohort if truth[r["sha"]]["commonjs"]!=truth[r["sha"]]["module"]]
            scores.append({"@id":NS+name+"-"+arm,"@type":"Score","cohort":name,"arm":arm,"cases":len(cohort),
                           **{g:sum(h[g] for h in hits.values()) for g in GOALS},"both":sum(all(h.values()) for h in hits.values()),
                           "oppositeLabels":len(changed),"bothOnOpposite":sum(all(hits[sha].values()) for sha in changed)})
        for control in ("masked","goal-fixed"):
            t,c=results["aware"],results[control]
            gains=sorted(k for k in t if all(t[k].values()) and not all(c[k].values()))
            losses=sorted(k for k in t if not all(t[k].values()) and all(c[k].values()))
            pairs.append({"@id":NS+name+"-vs-"+control,"@type":"FilePairContrast","cohort":name,"treatment":"aware","control":control,
                          "gained":len(gains),"lost":len(losses),"gains":gains,"losses":losses})
    gate=next(p for p in pairs if p["cohort"]=="import" and p["control"]=="masked")
    primary={s["arm"]:s["both"] for s in scores if s["cohort"]=="import"}
    return calibrated,scores,pairs,gate["gained"]>=1 and gate["lost"]==0 and primary["aware"]>primary["goal-fixed"]


def populations(imports,exports,node):
    return {"import":imports,"import-context":[r for r in imports if r["recording"]==CONTEXT],
            "import-fixed":[r for r in imports if r["recording"]==FIXED],"previous-export":exports,"previous-node":node}


def schedule(fit):
    return [(r,g) for i,r in enumerate(fit) for g in (GOALS if i%2==0 else reversed(GOALS))]


def study(stores,cache,fetch):
    stores.mkdir(mode=0o700,exist_ok=False)
    warm,fit,imports,exports,node,truth,bindings=load_cases(cache,fetch)
    groups=populations(imports,exports,node)
    evaluation=imports+exports+node
    runs={}
    def invoke(phase,arm,block,directory,schedule_,start):
        rows=[{**r,"requestedGoal":g,**({} if phase=="audit" else {"observation":{"goal":g,"pass":truth[r["sha"]][g]}})}
              for r,g in schedule_]
        measured=worker(phase,directory,rows,bindings,start,feature_visible=phase!="warm",
                        matched_mode="complement" if phase=="fit" else None,goal_visible=arm=="aware")
        (stores/(arm+"-"+block+".json")).write_bytes(dumps(measured))
        need(len(measured["rows"])==len(rows),"Incomplete native run")
        for row,out in zip(rows,measured["rows"],strict=True):
            g=row["requestedGoal"]
            need(out["requestedGoal"]==g and row["sha"]==out["sha"] and out["values"]==[
                1,row["exportInCjs"],row["inside"],0 if phase=="warm" else row["directFunction"],
                (1 if g=="module" else -1) if arm=="aware" else 0],"Wrong event or goal feature")
            for s in out.get("slots",[out]):
                lower=row["forecasts"][s["branch"]]
                need((s["prediction"],s["lowerTrace"])==(lower["prediction"],lower["trace"]),"Foreign lower forecast")
                if phase!="audit":
                    need(s["reward"]==int((s["prediction"]=="1")==truth[row["sha"]][g]),"Unbound reward")
        runs[arm,block]=measured
        return measured["end"]
    base=stores/"base";base.mkdir()
    common=invoke("warm","base","warm",base,[(r,"commonjs") for r in warm],None)
    need(common["revision"]==8 and common["visits"]==[4,4],"Common warmup differs")
    for arm in ("masked","aware"):
        path=stores/arm;copy_partition(base,path)
        end=common
        training=schedule(fit)
        for n in range(2):
            end=invoke("fit",arm,"fit"+str(n),path,training[16*n:16*(n+1)],end)
        need(end["revision"]==40 and end["visits"]==[36,36],"Incomplete final policy")
        for goal in GOALS:
            after=invoke("audit",arm,goal,path,[(r,goal) for r in evaluation],end)
            need(after==end,"Evaluation changed policy")
    need(len({r["pid"] for r in runs.values()})==len(runs)==9,"Missing fresh process witness")
    calibrated,scores,pairs,passed=compare(runs,fit,groups,truth)
    from goal_conditioning_validation import reconcile
    data={"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#"},"@id":NS+"study","@type":"prov:Activity",
          "prov:used":[{"@id":"urn:sha256:"+p} for p in (PROTOCOL,IMPORTS,INVENTORY,TRAINING,NATURAL)],
          "upperWrites":72,"matchedSlots":128,"auditReads":140,"syntaxChecks":118,"modelCalls":0,"sharedWrites":0,
          "baselines":calibrated,"scores":scores,"contrasts":pairs,
          "criterion":{"goal":"BOTH_GOALS_CORRECT_PER_FILE","minimumGains":1,"maximumLosses":0,"mustBeat":"goal-fixed",
                       "declaredJudge":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},"pass":passed},
          "inputs":[{"@id":NS+"source-"+r["sha"],"sha":r["sha"],"partition":group,
                     "recording":r["recording"],"inside":r["inside"],"directFunction":r["directFunction"],"exportInCjs":r["exportInCjs"],
                     **truth[r["sha"]],**({b:r["forecasts"][b]["prediction"]=="1" for b in BRANCHES} if group!="warm" else {})}
                    for group,items in (("warm",warm),("fit",fit),("import",imports),("previous-export",exports),("previous-node",node)) for r in items],
          "runs":[{"@id":NS+arm+"-"+block,"@type":"NativeRun","arm":arm,"block":block,**{k:v for k,v in r.items() if k not in ("pid","parentPid")}}
                  for (arm,block),r in runs.items()],
          "sourcePins":{name:digest((HERE/name).read_bytes()) for name in ("goal_conditioning.py","syntax-adaptation-worker.mjs",
                        "export-function-feature.mjs","export_feature_data.py","syntax_adaptation.py")}}
    reconcile(data,(warm,fit,imports,exports,node,truth,bindings))
    return data


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stores",required=True,type=Path)
    parser.add_argument("--cache",required=True,type=Path)
    parser.add_argument("--fetch",action="store_true")
    args=parser.parse_args()
    print(dumps(study(args.stores,args.cache,args.fetch)).decode(),end="")
