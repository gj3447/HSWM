"""Read paired native forecasts, verify reconstruction, and score both parse goals per source."""
import json
import shutil
import subprocess
from pathlib import Path

from lower_goal import BRANCHES, CONTEXT, FIXED, GOALS, HERE, IMPORTS, MODES, NS, PREVIOUS, PROTO, RETURNS, REV, TEST_SHA
from syntax_adaptation_data import pinned
from syntax_goal import digest, evaluate, need

CUBE=("base","a","b","c","ab","ac","bc","abc")
GATES=("exportInCjs","importInCjs","returnInEsm")


def files_for_groups(rows):
    return {name:[r for r in rows if r["group"]==group and (report is None or r["recording"]==report)]
            for group in ("import","return") for report,suffix in ((None,""),(CONTEXT,"-context"),(FIXED,"-fixed"))
            for name in [group+suffix]}


def score(cases, reads):
    outputs={(r["sha"],r["goal"],r["mode"],r["branch"]):r for r in reads}
    scores=[]; contrasts=[]
    for group,rows in files_for_groups(cases).items():
        hits={}
        for mode in MODES:
            for rule in (*BRANCHES,"three-rule","available"):
                result={}
                for r in rows:
                    by_goal={}
                    for g in GOALS:
                        pair=[outputs[r["sha"],g,mode,b] for b in BRANCHES]
                        if rule=="available":correct=any(o["prediction"]==r[g] for o in pair)
                        elif rule=="three-rule":correct=(not any(pair[0][k] for k in GATES))==r[g]
                        else:correct=outputs[r["sha"],g,mode,rule]["prediction"]==r[g]
                        by_goal[g]=correct
                    result[r["sha"]]=by_goal
                hits[mode,rule]=result
                scores.append({"@id":NS+group+"-"+mode+"-"+rule,"@type":"Score","cohort":group,"mode":mode,"rule":rule,
                    "cases":len(rows),"commonjs":sum(v["commonjs"] for v in result.values()),
                    "module":sum(v["module"] for v in result.values()),"both":sum(all(v.values()) for v in result.values())})
        for rule in (*BRANCHES,"three-rule","available"):
            before,after=hits["assigned",rule],hits["requested",rule]
            gains=sorted(s for s in before if all(after[s].values()) and not all(before[s].values()))
            losses=sorted(s for s in before if not all(after[s].values()) and all(before[s].values()))
            contrasts.append({"@id":NS+group+"-effect-"+rule,"@type":"Contrast","cohort":group,"rule":rule,
                              "gained":len(gains),"lost":len(losses),"gains":gains,"losses":losses})
    effect={(r["cohort"],r["rule"]):r for r in contrasts}
    result={(r["cohort"],r["mode"],r["rule"]):r["both"] for r in scores}
    primary=effect["import","available"];transfer=effect["return","available"]
    # For adoption the transfer cohort needs an actual delegate that beats the prespecified rule.
    mechanism=primary["gained"]>=1 and primary["lost"]==0
    adoption=(mechanism and transfer["lost"]==0 and max(result["return","requested",b] for b in BRANCHES)>
              result["return","requested","three-rule"])
    return scores,contrasts,{"mechanism":mechanism,"adopt":adoption}


def proof_for_training(read,info,policy):
    evidence=read(info["evidenceSha256"])
    need(evidence["training"]["partition"]=="TRAIN" and evidence["contract"]=="hswm-coalition-activation-outcomes/v1" and
         policy["coalitionOutcomeEvidence"]["sha256"]==info["evidenceSha256"] and policy["feedbackSha256"]==info["evidenceSha256"],
         "Unbound lower W feedback")
    data=[];seen=set()
    measured={i["eventSha256"]:i for i in evidence["measured"]}
    arms={a["candidateId"]:a for a in policy["arms"]}
    n=len(policy["config"]["featureNames"])
    expected={k:{"observations":0,"a":[[int(i==j) for j in range(n)] for i in range(n)],"b":[0]*n} for k in arms}
    for case in evidence["training"]["cases"]:
        event=json.loads(case["event"]);pin=case["observation"]["eventSha256"]
        obs=read(case["observation"]["receipt"]["sha256"]);out=obs["output"]
        need(obs["eventSha256"]==pin and obs["sourceSha256"]==event["sourceSha256"] and
             case["observation"]["output"]==out and out==str(int(obs["exit"]==0)),"Training measurement differs")
        m=measured[pin]; outcomes={}
        need(set(case["traces"])==set(CUBE),"Incomplete coalition cube")
        for arm in CUBE:
            h=case["traces"][arm]["sha256"];tr=read(h)
            need(tr["executionId"] not in seen,"Duplicate execution");seen.add(tr["executionId"])
            pred=read(tr["responseContent"]["sha256"])["prediction"]
            need(tr["prediction"]==pred and pred in ("0","1"),"Missing binary response")
            outcomes[arm]=int(pred==out)
        need(outcomes==m["values"],"Rewards differ from measured forecasts")
        features=[1]+[event[f] for f in policy["config"]["featureNames"][1:]]
        need(features==m["features"]["values"],"Changed training features")
        for pick in evidence["choices"]:
            arm=pick["arm"];k=pick["candidate"]
            reward=outcomes[arm];need(m["credit"]["pairScores"][arm]==reward,"Credit not bound to the actual candidate")
            e=expected[k];e["observations"]+=1
            for i,v in enumerate(features):
                e["b"][i]+=reward*v
                for j,w in enumerate(features):e["a"][i][j]+=v*w
        data.append({"sha":event["sourceSha256"],"event":pin,"measurement":case["observation"]["receipt"]["sha256"],
                     "exit":obs["exit"],"traces":{a:case["traces"][a]["sha256"] for a in CUBE},"rewards":outcomes})
    need(len(measured)==len(data)==12 and len(seen)==96 and all({k:a[k] for k in ("observations","a","b")}==expected[b]
         for b,a in arms.items()),"Lower policy statistics differ from training")
    return data


def assemble(original, raw, handoff, source_pins, pkg):
    need(subprocess.check_output(["node","--version"],text=True).strip()=="v24.20.0","Node version differs")
    cases=[]
    for r in original:
        labels={g:evaluate(shutil.which("node"),raw[r["sha"]],g) for g in GOALS}
        need(labels[r["goal"]]==(r["recordedExit"]==0),"Original parser did not reproduce")
        cases.append({"@id":NS+"file-"+r["sha"],"@type":"Source","sha":r["sha"],"path":r["path"],"group":r["group"],
                      "recording":r["recording"],"assigned":r["goal"],**labels})
    meta=json.loads((handoff/"actors.json").read_bytes())
    reads=[];policies={};training=None;executions=set();pids=set()
    for mode in MODES:
        for goal in GOALS:
            for branch in BRANCHES:
                rec=json.loads((handoff/(mode+"-"+goal+"-"+branch+".json")).read_bytes())
                need(rec["pid"]!=rec["parentPid"] and rec["pid"] not in pids and len(rec["rows"])==len(original),"Worker witness mismatch")
                pids.add(rec["pid"])
                info=meta["lower"][branch]
                objects=handoff/"journals"/info["directory"]/"objects"
                def read(sha):return pinned(objects/sha,sha)
                for row,r in zip(rec["rows"],original,strict=True):
                    sha=r["sha"];trace=read(row["traceSha256"]); req=read(row["requestSha256"])
                    resp=read(row["responseSha256"]); sent=read(row["wireRequest"]);reply=read(row["wireResponse"])
                    selected=req["assembly"]["selection"];event=json.loads(req["assembly"]["payload"]["event"])
                    need(trace["executionId"]==req["executionId"] and trace["executionId"] not in executions,"Foreign or reused execution")
                    executions.add(trace["executionId"])
                    need(trace["planSha256"]==row["planSha256"] and trace["selectionSha256"]==row["selectionSha256"]
                         and row["requestSha256"]==trace["requestContent"]["sha256"] and row["responseSha256"]==trace["responseContent"]["sha256"]
                         and row["wireRequest"]==trace["transport"]["request"]["sha256"] and row["wireResponse"]==trace["transport"]["response"]["sha256"],
                         "Trace readback differs")
                    need(req["prompt"]==sent["messages"][0]["content"] and json.loads(reply["choices"][0]["message"]["content"])==resp and
                         row["prediction"]==resp["prediction"]==trace["prediction"] and row["sourceSha256"]==sha==event["sourceSha256"] and
                         event["requestedGoal"]==goal and event["assignedGoal"]==r["goal"],"Input, evidence wire or response differs")
                    need(row["policyKey"]==selected["policyKey"]==info["policyKey"] and selected["policyContent"]["sha256"]==row["policySha256"]
                         and row["chosen"]==selected["candidateId"] and row["journalHeadSha256"]==info["head"] and
                         row["policyOwner"]==info["owner"] and row["evidenceSha256"]==info["evidenceSha256"] and
                         row["exit"] is None and row["revision"]==1 and row["processId"]==rec["pid"],"Wrong lower policy/worker")
                    if branch not in policies:
                        policy=read(row["policySha256"]); proof=proof_for_training(read,info,policy)
                        if training is None:training=proof
                        else:need(training==proof,"Lower arms trained on different observations")
                        policies[branch]={k:v for k,v in info.items() if k!="directory"}|{"contentSha256":row["policySha256"],
                            "encoder":policy["config"],"armObservations":[a["observations"] for a in policy["arms"]]}
                    need(policies[branch]["contentSha256"]==row["policySha256"],"Policy drift during assessment")
                    if mode=="assigned" or goal==r["goal"]:
                        need(row["prediction"]==r["forecasts"][branch]["prediction"],"Original assigned forecast did not reproduce")
                    gates={f:event[f] for f in GATES}
                    need(selected["features"]["values"]==[1]+[gates[f] for f in policies[branch]["encoder"]["featureNames"][1:]],"Gate mapping drift")
                    reads.append({"@id":NS+mode+"-"+goal+"-"+branch+"-"+sha,"@type":"Readback","sha":sha,"goal":goal,
                                  "mode":mode,"branch":branch,"chosen":row["chosen"],"prediction":row["prediction"]=="1",
                                  **gates,"archivedLowerTrace":r["forecasts"][branch]["trace"],"trace":row["traceSha256"],
                                  "request":row["requestSha256"],"wire":row["wireRequest"],"wireReply":row["wireResponse"],
                                  "response":row["responseSha256"],"execution":trace["executionId"],"event":row["eventSha256"],
                                  "plan":row["planSha256"],"policy":row["policySha256"],"head":info["head"]})
    need(len(executions)==160 and len(pids)==8,"Missing blinded assessment")
    scores,contrasts,gate=score(cases,reads)
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#"},"@id":NS+"experiment","@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+h} for h in (PROTO,IMPORTS,RETURNS,PREVIOUS,CONTEXT,FIXED)],
            "implementation":REV,"sourcePins":source_pins,"nativePins":{p.stem:digest(p.read_bytes()) for p in
            (pkg/"dist"/s for s in ("semantic-context-activation-domain.js","semantic-context-activation-runtime.js","semantic-context-runtime.js","semantic-context-finite-execution-domain.js"))},
            "driverPins":{s:digest((HERE/s).read_bytes()) for s in ("lower_goal.py","lower_goal_results.py","lower-goal-event.mjs","lower-goal-probe.mjs")},
            "workerSha256":meta["workerSha256"],"nodeVersion":"v24.20.0","modelCalls":0,"sharedWrites":0,
            "trainingExecutions":96,"lowerLearningAdmissions":2,"freshLowerReads":160,"assessmentProcesses":8,
            "trainingChecks":12,"assessmentChecks":40,"policies":policies,"training":training,"inputs":cases,"reads":reads,
            "scores":scores,"contrasts":contrasts,"criterion":{"owner":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},**gate}}
