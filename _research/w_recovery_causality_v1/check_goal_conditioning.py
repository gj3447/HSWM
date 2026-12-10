"""Verify public inputs, ridge predictions, matched native evidence and graph readbacks."""
import argparse
import copy
import json
from pathlib import Path
import subprocess
import tempfile

from check_matched_feedback import verify_batch_objects
from check_syntax_adaptation import verify_successor, verify_trace
from goal_conditioning import DIR, GOALS, load_cases, need, pinned, populations
from goal_conditioning_bundle import BUNDLE, PIN, ROOT, project
from goal_conditioning_validation import reconcile


def private_check(data, parts, root):
    inputs={r["sha"]:r for group in parts[:5] for r in group}
    parents,children=set(),set()
    for run in data["runs"]:
        arm,block,phase=run["arm"],run["block"],run["phase"]
        private=json.loads((root/(arm+"-"+block+".json")).read_bytes())
        parents.add(private.pop("parentPid"));children.add(private.pop("pid"))
        need(private=={k:v for k,v in run.items() if k not in ("@id","@type","arm","block")},"Private run differs")
        def read(pin):
            return pinned(root/arm/"objects"/pin,pin)
        for h in run["rows"]:
            src=inputs[h["sha"]];goal=h["requestedGoal"]
            expected=dict(sourceSha256=h["sha"],goal=goal,exportInCjs=src["exportInCjs"],exportInsideTemplate=src["inside"],
                          directExportFunction=h["values"][3],goalCode=h["values"][4],recording=src["recording"])
            if phase=="fit":
                verify_batch_objects(read,h,"complement",expected,feature_source="EVENT_FIELDS")
            else:
                selected,event,policy=verify_trace(read,h)
                need(event==expected and selected.get("featureSource")=="EVENT_FIELDS" and selected["features"]["values"]==h["values"] and
                     policy["config"]["featureNames"]==["bias","exportInCjs","exportInsideTemplate","directExportFunction","goalCode"],
                     "Stored event or policy-bound coordinate differs")
                if phase=="warm":verify_successor(read,h,selected,event,policy)
    need(len(children)==9 and len(parents)==1 and parents.isdisjoint(children),"Missing native process witness")


def graph_check(data):
    need(json.loads((ROOT/BUNDLE).read_bytes())==project(),"Incorrect native projection")
    def query(name):
        result=json.loads(subprocess.check_output([ROOT/"src/hswm/effect-runtime/bin/hswm-workspace","query","w-syntax",name,"--checkout",ROOT],timeout=90))
        return [{k:v["value"] for k,v in row.items()} for row in result["result"]]
    metrics=("cases","commonjs","module","both","oppositeLabels","bothOnOpposite")
    expected={(s["cohort"],s["arm"]):tuple(s[k] for k in metrics) for s in data["scores"]}
    rows=query("goal-scores")
    need(len(rows)==len(expected)==25 and {(s["cohort"],s["arm"]):tuple(int(s[k]) for k in metrics) for s in rows}==expected,
         "Incorrect population or joint-score query")
    gate,=query("goal-decision");main=next(c for c in data["contrasts"] if c["cohort"]=="import" and c["control"]=="masked")
    need((int(gate["cases"]),int(gate["gained"]),int(gate["lost"]),int(gate["fixedBoth"]),gate["verdict"])==
         (10,main["gained"],main["lost"],expected["import","goal-fixed"][3],"PROCEED" if data["criterion"]["pass"] else "HOLD"),
         "Graph criterion differs")
    reads=query("goal-readback")
    runs={(r["arm"],r["block"]):r for r in data["runs"]}
    lookup={}
    for arm in ("masked","aware"):
        c,m=[runs[arm,g] for g in GOALS]
        for a,b in zip(c["rows"],m["rows"],strict=True):
            lookup[a["sha"],arm]=(a["revision"],a["policy"],c["start"]["head"],a["values"][-1],b["values"][-1],
                                   a["branch"],b["branch"],a["request"],b["request"])
    need(len(reads)==len(lookup)==70 and {(r["sha"],r["arm"]):(int(r["revision"]),r["policy"],r["head"],int(r["cjsCode"]),
         int(r["esmCode"]),r["cjsBranch"],r["esmBranch"],r["cjsRequest"],r["esmRequest"]) for r in reads}==lookup,"Unbound policy pair")
    inputs=data["inputs"]
    groups=populations([i for i in inputs if i["partition"]=="import"],[i for i in inputs if i["partition"]=="previous-export"],
                       [i for i in inputs if i["partition"]=="previous-node"])
    support={}
    for group,files in groups.items():
        possible=[tuple(any(i[b]==i[g] for b in ("bias","contextual")) for g in GOALS) for i in files]
        switched={arm:sum(lookup[i["sha"],arm][5]!=lookup[i["sha"],arm][6] for i in files) for arm in ("masked","aware")}
        support[group]=(len(files),sum(all(p) for p in possible),sum(not p[0] for p in possible),sum(not p[1] for p in possible),
                        switched["aware"],switched["masked"])
    need({r["cohort"]:tuple(int(r[k]) for k in ("cases","bothPossible","cjsUnavailable","esmUnavailable","awareSwitches","maskedSwitches"))
          for r in query("goal-support")}==support,"Delegate coverage or goal-sensitive selection differs")
    baselines = query("goal-baseline")
    need(len(baselines)==2 and {row["goal"] for row in baselines}==set(GOALS),"Missing or repeated calibrated baseline")
    for baseline in baselines:
        cal=data["baselines"][baseline["goal"]]
        need((int(baseline["cases"]),int(baseline["biasCorrect"]),int(baseline["contextualCorrect"]),baseline["branch"])==
             (cal["trainingCases"],cal["trainingCorrect"]["bias"],cal["trainingCorrect"]["contextual"],cal["branch"]),
             "Baseline calibration differs from TRAIN outcomes")
    observations=query("goal-learning")
    wanted={(run["arm"],row["revision"]):(row["requestedGoal"],row["sha"],row["values"][-1],row["observedPass"],row["feedback"],
            row["policy"],row["successor"]) for run in data["runs"] if run["phase"]!="audit" for row in run["rows"]}
    need(len(observations)==len(wanted)==72 and {(r["arm"],int(r["rev"])):(r["goal"],r["case"],int(r["code"]),r["label"]=="true",
         r["feedback"],r["before"],r["after"]) for r in observations}==wanted,"Native learning query differs")

    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/"variant.json"
        for change in ("wrong-evaluation-code","cross-policy","wrong-oracle"):
            trial=project()
            props=[n["properties"] for n in trial["nodes"]]
            if change=="wrong-oracle":
                observed=next(n for n in props if n["standard_graph_role"]=="GOAL_UPDATE")
                observed["observed_pass"]=not observed["observed_pass"]
            else:
                read=next(n for n in props if n["standard_graph_role"]=="GOAL_READ" and n["goal_arm"]=="aware")
                if change=="wrong-evaluation-code":read["cjs_code"]=1
                else:read["read_digest"]="0"*64
            path.write_text(json.dumps(trial))
            result=subprocess.run([ROOT/"src/hswm/effect-runtime/bin/hswm-kg-bundle","validate","--source","goals="+str(path),
                "--profile","v2","--shapes",ROOT/"ontology/queries/hswm_w_syntax_2026-12-09/goal-shapes.ttl"],
                capture_output=True,timeout=90)
            need(result.returncode==1 and not json.loads(result.stdout)["conforms"],"SHACL accepted "+change)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--fetch",action="store_true")
    p.add_argument("--stores",type=Path)
    args=p.parse_args()
    data=pinned(DIR/(PIN+".jsonld"),PIN)
    criterion=data["criterion"]
    need((criterion["goal"],criterion["minimumGains"],criterion["maximumLosses"],criterion["mustBeat"])==
         ("BOTH_GOALS_CORRECT_PER_FILE",1,0,"goal-fixed"),"Unexpected paired decision semantics")
    parts=load_cases(args.cache,args.fetch)
    reconcile(data,parts)
    for case in ("wrong-code","wrong-label","wrong-policy","wrong-baseline","mixed-goal"):
        bad=copy.deepcopy(data)
        runs={(r["arm"],r["block"]):r for r in bad["runs"]}
        if case=="wrong-code":runs["aware","module"]["rows"][0]["values"][4]=-1
        elif case=="wrong-label":runs["aware","fit0"]["rows"][0]["observedPass"]^=True
        elif case=="wrong-policy":runs["masked","commonjs"]["start"]["policySha256"]="f"*64
        elif case=="wrong-baseline":bad["baselines"]["module"]["trainingCorrect"]["bias"]+=1
        else:runs["aware","commonjs"]["rows"][0]=runs["aware","module"]["rows"][0]
        try:reconcile(bad,parts)
        except ValueError:continue
        raise ValueError("Accepted mutation: "+case)
    if args.stores:private_check(data,parts,args.stores)
    graph_check(data)
    print("원본 59개·구문 검사 118회, W 갱신 72건, 평가 읽기 140건, 목표별 점수와 파일 짝 대조 확인. 영수증 변조 5종 및 SHACL 변조 3종 거부.")
