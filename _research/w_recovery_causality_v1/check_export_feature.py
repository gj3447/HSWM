"""Recompute physical outcomes, policy scores, paired graph results, and optional native byte evidence."""
import argparse
import copy
import json
from pathlib import Path
import re
import subprocess

from check_syntax_adaptation import verify_successor, verify_trace
from export_feature import INVENTORY, checked_rows, score, trace_scores
from export_feature_bundle import BUNDLE, PIN, project
from export_feature_opportunity import enumerate_routes, full_forecasts
from export_feature_data import DIR, prepare, pinned
from syntax_adaptation_data import ROOT
from syntax_goal import need


def reconcile(receipt, warm, adapt, primary, previous, truth):
    rows = warm+adapt+primary+previous
    samples = {r["sha"]:r for r in rows}
    public = {r["sha"]:r for r in receipt["inputs"]}
    need(len(public)==len(receipt["inputs"])==49 and public.keys()==samples.keys(),"Unexpected input population")
    for group,cohort in (("warm",warm),("fit",adapt),("primary",primary),("previous-node",previous)):
        for r in cohort:
            actual=public[r["sha"]]
            need((actual["inside"],actual["directFunction"],actual["recording"],actual["cohort"]) ==
                 (r["inside"],r["directFunction"],r["recording"],group)
                 and all(actual[g]==truth[r["sha"]][g] for g in ("module","commonjs")),"Source or independent oracle differs")
    runs = {(r["phase"],r["cell"]):r for r in receipt["workers"]}
    need(len(runs)==len(receipt["workers"])==7,"Missing or duplicated native process")
    base = runs["warm","base"]
    need(base["visible"] is False and base["start"]["revision"]==0 and base["end"]["revision"]==8 and base["end"]["visits"]==[4,4],
         "Common initial learning differs")
    checked_rows(base,warm,truth,"commonjs")
    audits = {}
    for cell in ("00","01","10","11"):
        fit = runs["fit",cell[0]]
        need(fit["start"] == base["end"] and fit["end"]["revision"]==24 and fit["visible"]==(cell[0]=="1"),"Wrong training fork")
        checked_rows(fit,adapt,truth,"module")
        audit = runs["audit",cell]
        need(audit["start"]==fit["end"] and audit["visible"]==(cell[1]=="1"),"Reopening or tool configuration differs")
        checked_rows(audit,primary+previous,truth)
        trace_scores([base,fit],audit,samples)
        audits[cell]=audit
    scores, contrasts=score(primary,previous,truth,audits)
    need(scores==receipt["scores"] and contrasts==receipt["contrasts"],"Incorrect cohort or treatment direction")
    gate = next(c for c in contrasts if (c["cohort"],c["goal"],c["treatment"],c["control"])==("primary","module","11","00"))
    need(receipt["criterion"]["compares"]["@id"]==gate["@id"] and receipt["criterion"]["pass"] ==
         (gate["gained"]>=1 and gate["lost"]==0),"Precommitted decision differs")
    need(receipt["isolatedLearningAdmissions"]==40 and receipt["freshAuditReads"]==100 and receipt["syntaxChecks"]==2*len(samples)
         and receipt["newModelCalls"]==receipt["sharedWrites"]==0,"Scope or count differs")


def verify_private(receipt, stores, samples):
    parents, children=set(),set()
    for run in receipt["workers"]:
        phase,cell=run["phase"],run["cell"]
        worker=json.loads((stores/(phase+"-"+cell+".json")).read_bytes())
        parents.add(worker["parentPid"]);children.add(worker["pid"])
        need(all(worker[k]==run[k] for k in ("phase","cell","visible","start","end"))
             and [{**r,"ordinal":i+1} for i,r in enumerate(worker["rows"])]==run["rows"],"Private worker differs")
        location=stores/("base" if phase=="warm" else "fit-"+cell[0])/"objects"
        def read(pin):
            need(re.fullmatch("[a-f0-9]{64}",pin),"Invalid content address")
            return pinned(location/pin,pin)
        for h in run["rows"]:
            selection,event,policy=verify_trace(read,h)
            expected_goal="commonjs" if phase=="warm" else "module"
            need(event==dict(sourceSha256=h["sha"],goal=expected_goal,exportInCjs=1,
                             exportInsideTemplate=samples[h["sha"]]["inside"],directExportFunction=h["values"][-1],
                             recording=samples[h["sha"]]["recording"])
                 and selection["features"]["values"]==h["values"] and len(h["values"])==4
                 and policy["config"]["featureNames"]==["bias","exportInCjs","exportInsideTemplate","directExportFunction"]
                 and [{k:s[k] for k in ("candidateId","score")} for s in selection["scores"]]==h["scores"],
                 "Native request features, score, or exposed fields differ")
            if phase!="audit":
                verify_successor(read,h,selection,event,policy)
    need(len(children)==7 and len(parents)==1 and parents.isdisjoint(children),"PID witnesses differ")


def check_workspace(receipt):
    need(json.loads((ROOT/BUNDLE).read_bytes())==project(),"Projection bytes or contents differ")
    cli=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace"
    def query(alias):
        result=json.loads(subprocess.check_output([cli,"query","w-syntax",alias,"--checkout",ROOT],timeout=90))
        return [{k:v["value"] for k,v in r.items()} for r in result["result"]]
    scores={(s["cohort"],s["goal"],s["cell"]):s["correct"] for s in receipt["scores"]}
    controls={ (c["cohort"],c["goal"],c["treatment"],c["control"]):
               (c["cases"],scores[c["cohort"],c["goal"],c["treatment"]],scores[c["cohort"],c["goal"],c["control"]],c["gained"],c["lost"])
               for c in receipt["contrasts"]}
    rows=query("feature-effects")
    need(len(rows)==40 and {(r["cohort"],r["goal"],r["treatment"],r["control"]):tuple(int(r[k]) for k in
         ("cases","treatmentCorrect","controlCorrect","gained","lost")) for r in rows}==controls,"Workspace contrasts differ")
    gate,=query("feature-decision")
    need(gate["verdict"]==("PROCEED" if receipt["criterion"]["pass"] else "HOLD") and
         (gate["cohort"],gate["treatment"],gate["control"],gate["minimumGains"],gate["maximumLosses"])==
         ("primary","11","00","1","0"),"Workspace program differs")
    reads=query("feature-choices")
    expected={(run["cell"],r["sha"]):(r["measuredFunction"],r["values"][-1],r["branch"],r["prediction"]=="1",
              r["revision"],r["policy"],r["upperTrace"],r["lowerTrace"])
              for run in receipt["workers"] if run["phase"]=="audit" for r in run["rows"]}
    need(len(reads)==100 and {(r["cell"],r["sha"]):(int(r["actualBit"]),int(r["usedBit"]),r["branch"],r["prediction"]=="true",
         int(r["revision"]),r["policy"],r["upperTrace"],r["lowerTrace"]) for r in reads}==expected,"Unbound audit reading")
    forecasts=full_forecasts()
    tables=list(enumerate_routes(receipt,forecasts))
    expected_tables={(r["extended"]," / ".join(k+"="+b for k,b in zip(r["groups"],r["picks"],strict=True))):
                     (r["fit"],r["primary"],r["previous-node"]) for r in tables}
    opportunities=query("feature-opportunity")
    need(len(opportunities)==len(tables) and {(r["extended"]=="true",r["mapping"]):(int(r["fitCorrect"]),int(r["primaryCorrect"]),
         int(r["nodeCorrect"])) for r in opportunities}==expected_tables,"Full-information diagnostic differs")
    support={}
    facts={r["sha"]:r for r in receipt["inputs"]}
    for run in receipt["workers"]:
        if run["phase"]=="fit":
            for r in run["rows"]:
                i=facts[r["sha"]]
                other="bias" if r["branch"]=="contextual" else "contextual"
                counts=support.setdefault((run["cell"],i["directFunction"]),[0,0,0])
                counts[0]+=1
                counts[1]+=r["reward"]
                counts[2]+=forecasts[r["sha"]][other][0]==i["module"]
    need({(r["cell"],int(r["functionBit"])):[int(r[k]) for k in ("visits","selectedCorrect","otherCorrect")]
          for r in query("feature-exposure")}==support,"Unselected response comparison differs")
    updates=query("feature-learning")
    expected={(run["cell"],r["revision"]):(r["sha"],r["values"][-1],r["reward"],r["policy"],r["successor"],r["feedback"])
              for run in receipt["workers"] if run["phase"]!="audit" for r in run["rows"]}
    need(len(updates)==40 and {(r["cell"],int(r["revision"])):(r["sha"],int(r["usedBit"]),int(r["reward"]),r["prior"],
         r["next"],r["feedback"]) for r in updates}==expected,"Unbound feedback")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,required=True)
    parser.add_argument("--fetch",action="store_true")
    parser.add_argument("--stores",type=Path)
    args=parser.parse_args()
    receipt=pinned(DIR/(PIN+".jsonld"),PIN)
    warm,adapt,primary,previous,truth,_=prepare(args.cache,args.fetch,pinned(DIR/(INVENTORY+".json"),INVENTORY))
    reconcile(receipt,warm,adapt,primary,previous,truth)
    for mutation in ("fold","bit","fork","feedback"):
        changed=copy.deepcopy(receipt)
        if mutation=="fold":
            next(r for r in changed["inputs"] if r["cohort"]=="primary")["cohort"]="previous-node"
        elif mutation=="bit":
            changed["workers"][-1]["rows"][0]["values"][-1] ^= 1
        elif mutation=="fork":
            changed["workers"][2]["start"]["head"]="0"*64
        else:
            changed["workers"][1]["rows"][0]["reward"] ^= 1
        try:
            reconcile(changed,warm,adapt,primary,previous,truth)
        except ValueError:
            continue
        raise ValueError("Mutation accepted: "+mutation)
    if args.stores:
        verify_private(receipt,args.stores,{r["sha"]:r for r in warm+adapt+primary+previous})
    check_workspace(receipt)
    print("구문 검사 98회, 갱신 40건, 새 프로세스의 평가 100건, 짝대조 40개, 사전 기준 일치. 오류 4종 거부.")
