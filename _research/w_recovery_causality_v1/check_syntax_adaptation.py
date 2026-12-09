"""Recheck the public experiment against fresh syntax measurements, optionally against raw native objects."""
import argparse
import copy
import json
from pathlib import Path
import re
import subprocess

from syntax_adaptation import TRAINING, checked_rows, paired
from syntax_adaptation_bundle import BUNDLE, PIN, project
from syntax_adaptation_data import DIR, ROOT, inputs, pinned

from syntax_goal import digest, need, predict


def verify_receipt(data, warm, adapt, audit, truth):
    runs = {(r["phase"],r["arm"]):r for r in data["workers"]}
    base = runs["warm","base"]
    need(base["start"]["revision"] == 0 and base["end"]["revision"] == 8, "Wrong common warmup")
    checked_rows(base,warm,truth,"commonjs")
    results = {}
    for arm in ("frozen","legacy","new"):
        history, sources = list(base["rows"]), list(warm)
        before = base["end"]
        if arm != "frozen":
            fit = runs["fit",arm]
            need(fit["start"] == before and fit["end"]["revision"] == 24, "Branches did not start at common r8")
            checked_rows(fit,adapt,truth,"commonjs" if arm == "legacy" else "module")
            history.extend(fit["rows"])
            sources.extend(adapt)
            before = fit["end"]
        result = runs["audit",arm]
        need(result["start"] == before, "Fresh process did not read final policy and journal")
        checked_rows(result,audit,truth)
        trained = [{"branch":r["branch"], "insideTemplate":s["inside"]} for r,s in zip(history,sources,strict=True)]
        for s,row in zip(audit,result["rows"],strict=True):
            need(predict(trained,[r["reward"] for r in history],s["inside"]) == row["branch"], "Ridge choice differs")
        results[arm] = result
    scores, contrasts = paired(audit,truth,results)
    need(scores == data["scores"] and contrasts == data["contrasts"], "Incorrect paired endpoints")
    gate = next(c for c in contrasts if c["goal"]=="module" and c["control"]=="legacy")
    need(data["criterion"]["pass"] == (gate["gained"]>0 and gate["lost"]==0), "Wrong prospective decision")
    need({o["sha"]:{k:o[k] for k in ("commonjs","module")} for o in data["checkerResults"]} == truth, "Oracle mismatch")
    need(len(runs) == len(data["workers"]) == 6 and data["isolatedLearningAdmissions"] == len(base["rows"]) +
         sum(len(runs["fit",a]["rows"]) for a in ("legacy","new")) == 40 and data["sharedWrites"] == data["newModelCalls"] == 0,
         "Counts or execution scope differ")


def verify_trace(content, h):
    trace = content(h["upperTrace"])
    request = content(h["request"])
    response = content(trace["responseContent"]["sha256"])
    policy = content(h["policy"])
    selected = request["assembly"]["selection"]
    event = json.loads(request["assembly"]["payload"]["event"])
    need(trace["requestContent"]["sha256"] == h["request"] and trace["prediction"] == response["prediction"] == h["prediction"]
         and event["sourceSha256"] == h["sha"] and selected["candidateId"] == h["branch"]
         and selected["policyContent"]["sha256"] == h["policy"] and selected["policyKey"]["revisionId"] == h["revision"]
         and response["uncertainty"] == "recorded lower:"+h["lowerTrace"], "Trace or native policy mismatch")
    return selected, event, policy


def verify_successor(content, h, selected, event, policy):
    feedback, measurement, successor = map(content,(h["feedback"],h["measurement"],h["successor"]))
    need(feedback["source"] == "node:--check:sha256:"+h["measurement"] and feedback["reward"] == h["reward"]
         and feedback["policyKey"] == selected["policyKey"] and feedback["traceContent"]["sha256"] == h["upperTrace"]
         and measurement == dict(sha=h["sha"],goal=h["oracle"],**{"pass":h["observedPass"]},
                                 lowerTrace=h["lowerTrace"],recording=event["recording"],upperTrace=h["upperTrace"]),
         "Unbound feedback")
    expected = copy.deepcopy(policy)
    expected["feedbackSha256"] = h["feedback"]
    chosen = next(a for a in expected["arms"] if a["candidateId"] == h["branch"])
    x = selected["features"]["values"]
    for i,v in enumerate(x):
        chosen["b"][i] += h["reward"]*v
        for j,w in enumerate(x):
            chosen["a"][i][j] += v*w
    chosen["observations"] += 1
    need(successor == expected, "Successor contents differ from independently computed update")


def verify_objects(data, root):
    witnesses, parents, margins = set(), set(), {}
    for run in data["workers"]:
        arm = run["arm"]
        saved = json.loads((root/("warm.json" if arm=="base" else arm+"-"+run["phase"]+".json")).read_bytes())
        need(saved["phase"] == run["phase"] and saved["start"] == run["start"] and saved["end"] == run["end"]
             and [{**r,"ordinal":i+1} for i,r in enumerate(saved["rows"])] == run["rows"], "Private worker report mismatch")
        witnesses.add(saved["pid"])
        parents.add(saved["parentPid"])
        path = root / ("frozen" if arm == "base" else arm)
        def content(pin):
            need(re.fullmatch(r"[0-9a-f]{64}",pin), "Invalid native object identity")
            return pinned(path/"objects"/pin,pin)
        for h in run["rows"]:
            selected,event,policy = verify_trace(content,h)
            if run["phase"] == "audit":
                candidates = {s["candidateId"]:s["score"] for s in selected["scores"]}
                margin = candidates["contextual"] - candidates["bias"]
                group = (arm,event["exportInsideTemplate"])
                need(margins.setdefault(group,margin) == margin
                     and ("contextual" if margin>0 else "bias")==h["branch"], "Held-out score or choice differs")
                continue
            verify_successor(content,h,selected,event,policy)
    need(len(witnesses)==6 and len(parents)==1 and witnesses.isdisjoint(parents),"Archived process witnesses differ")
    print("평가 선택 점수 차이 (contextual − bias)", {str(k):round(v,6) for k,v in sorted(margins.items())})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache",type=Path,required=True)
    parser.add_argument("--fetch",action="store_true")
    parser.add_argument("--stores",type=Path,help="optional original private journal roots")
    args = parser.parse_args()
    data = pinned(DIR/(PIN+".jsonld"),PIN)
    warm,adapt,audit,truth,_ = inputs(pinned(DIR/(TRAINING+".json"),TRAINING),args.cache,args.fetch)
    verify_receipt(data,warm,adapt,audit,truth)
    if args.stores:
        verify_objects(data,args.stores)
    for kind in ("fork","reward","read"):
        bad = copy.deepcopy(data)
        if kind=="fork":
            bad["workers"][1]["start"]["head"] = "0"*64
        elif kind=="reward":
            bad["workers"][2]["rows"][0]["reward"] ^= 1
        else:
            bad["workers"][-1]["rows"][0]["policy"] = "0"*64
        try:
            verify_receipt(bad,warm,adapt,audit,truth)
        except ValueError:
            continue
        raise ValueError("Accepted mutation: "+kind)
    need(json.loads((ROOT/BUNDLE).read_bytes()) == project(), "Workspace projection differs")
    cli=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace"
    def query(name):
        result=json.loads(subprocess.check_output([cli,"query","w-syntax",name,"--checkout",ROOT],timeout=45))
        return [{k:v["value"] for k,v in r.items()} for r in result["result"]]
    effects=query("adaptation")
    scores = {(s["goal"],s["arm"]):s["correct"] for s in data["scores"]}
    expected = {(c["goal"],c["control"]):[15,scores[c["goal"],"new"],scores[c["goal"],c["control"]],c["gained"],c["lost"]] for c in data["contrasts"]}
    need(len(effects)==4 and {(r["goal"],r["control"]):[int(r[k]) for k in ("cases","newCorrect","controlCorrect","gained","lost")] for r in effects}==expected,
         "Paired workspace query mismatch")
    support = {}
    for partition,items in (("warmup",warm),("adapt",adapt),("audit",audit)):
        for inside in (0,1):
            labels = [truth[i["sha"]] for i in items if i["inside"]==inside]
            support[partition,inside]=(len(labels),sum(l["commonjs"] for l in labels),sum(l["module"] for l in labels))
    observed_support = query("adaptation-support")
    need(len(observed_support)==6 and {(r["partition"],int(r["inside"])):tuple(int(r[k]) for k in ("cases","commonjsPass","modulePass"))
                                      for r in observed_support}==support, "Source support differs")
    actual = query("adaptation-learning")
    expected_updates = {(run["arm"],r["revision"]):(r["sha"],r["oracle"],r["branch"],r["reward"],r["policy"],r["successor"],r["feedback"],r["lowerTrace"])
                        for run in data["workers"] if run["phase"] != "audit" for r in run["rows"]}
    need(len(actual)==40 and all(int(r["nextRevision"])==int(r["priorRevision"])+1 for r in actual) and
         {(r["arm"],int(r["priorRevision"])):(r["case"],r["goal"],r["branch"],int(r["reward"]),r["prior"],r["next"],r["outcome"],r["lowerTrace"]) for r in actual}==expected_updates,
         "Feedback lineage query mismatch")
    print("구문 검사 78회, 학습 반영 40건, 평가 판본 읽기 45건, 짝대조 4개 검증. 오류 주입 3종 거부.")
    if args.stores:
        print("원 네이티브 요청·응답·정책과 실제 후속 정책 객체 40개의 수치 및 지문 검산 통과.")


if __name__ == "__main__":
    main()
