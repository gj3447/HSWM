"""Score native decisions and coverage separately, preserving matched gains and losses."""
import json

from check_lower_goal import verify_native_read
from lower_goal import BRANCHES, GOALS, HERE, REV
from lower_goal_results import GATES, proof_for_training
from syntax_goal import digest, evaluate, need
from syntax_adaptation_data import pinned
from syntax_scope import FRESH, LOWER_PIN, MODES, NS, PROTOCOL, REPORT

RULES=(*BRANCHES,"three-rule","available")


def all_scores(cases):
    scores=[];effects=[]
    for name,items in (("primary",[c for c in cases if not c["previous"]]),
                       ("previous",[c for c in cases if c["previous"]]),
                       *((age+"-"+grp,[c for c in cases if c["previous"]==(age=="previous") and c["group"]==grp])
                         for age in ("primary","previous") for grp in ("import","return"))):
        expected=12 if name=="primary" else 20 if name=="previous" else 10 if name.startswith("previous-") else 6
        need(len(items)==expected,"Wrong preregistered denominator")
        for rule in RULES:
            both={}
            for mode in MODES:
                hits={}
                for c in items:
                    by_goal={}
                    for g in GOALS:
                        event=next(v for v in c["conditions"] if v["mode"]==mode and v["goal"]==g)
                        p=[event[b]["pass"] for b in BRANCHES] if rule=="available" else [
                            not any(event["gates"]) if rule=="three-rule" else event[rule]["pass"]]
                        by_goal[g]=c[g] in p
                    hits[c["sha"]]=by_goal
                both[mode]={sha:all(v.values()) for sha,v in hits.items()}
                scores.append({"cohort":name,"rule":rule,"mode":mode,"files":len(items),"both":sum(both[mode].values()),
                               **{g:sum(v[g] for v in hits.values()) for g in GOALS}})
            for baseline in ("requested","nodes"):
                before=both[baseline];after=both["scoped"]
                gains=sorted(k for k in before if after[k] and not before[k]);lost=sorted(k for k in before if before[k] and not after[k])
                effects.append({"cohort":name,"rule":rule,"control":baseline,"treatment":"scoped","gained":len(gains),"lost":len(lost),
                                "gains":gains,"losses":lost})
    main=[e for e in effects if e["cohort"]=="primary" and e["rule"]=="available"]
    supported=len(main)==2 and all(e["gained"]>=1 and e["lost"]==0 for e in main)
    main_scores={s["rule"]:s["both"] for s in scores if s["cohort"]=="primary" and s["mode"]=="scoped"}
    return scores,effects,{"scopeSupported":supported,"learnedAdvantage":max(main_scores[b] for b in BRANCHES)>main_scores["three-rule"]}


def assemble(original,rows,raw,handoff,reports,history,exact):
    spec=json.loads((handoff/"actors.json").read_bytes())
    sites=json.loads((reports/"sites.json").read_bytes())
    cases=[]
    for r,witness in zip(rows,sites,strict=True):
        truth={g:evaluate("node",raw[r["sha"]],g) for g in GOALS}
        need(truth[r["assigned"]]==(r["recordedExit"]==0),"Wrong original syntax goal")
        cases.append({"@id":NS+"source-"+r["sha"],"@type":"Source","sha":r["sha"],"path":r["path"],"group":r["group"],
                      "previous":r["previous"],"assigned":r["assigned"],**truth,"sites":witness,"conditions":[]})
    archive={(r["sha"],r["goal"],r["branch"]):r for r in original["reads"] if r["mode"]=="requested"}
    policies={};pids=set();parents=set();executions=set();traces=set()
    for mode in MODES:
        for g in GOALS:
            events=[{"mode":mode,"goal":g} for _ in cases]
            for b in BRANCHES:
                info=spec["lower"][b]
                root=handoff/"journals"/info["directory"]
                def read(h):return pinned(root/"objects"/h,h)
                report=json.loads((reports/(mode+"-"+g+"-"+b+".json")).read_bytes())
                pids.add(report["pid"]);parents.add(report["parentPid"])
                for c,event,row in zip(cases,events,report["rows"],strict=True):
                    policy=read(row["policySha256"]);trace=read(row["traceSha256"]);request=read(row["requestSha256"])
                    packet=json.loads(request["assembly"]["payload"]["event"])
                    bits=[packet[f] for f in GATES]; sha=c["sha"]
                    if "gates" not in event:event["gates"]=bits;event["event"]=row["eventSha256"]
                    need(event["gates"]==bits and event["event"]==row["eventSha256"] and packet["assignedGoal"]==c["assigned"],
                         "Delegates used different events")
                    need(trace["executionId"] not in executions and row["traceSha256"] not in traces,"Reused native execution")
                    executions.add(trace["executionId"]);traces.add(row["traceSha256"])
                    if b not in policies:
                        admitted=pinned(root/"journal-objects"/info["head"],info["head"])
                        binding=next(w for w in admitted["writeBindings"] if w["key"]==info["policyKey"])
                        need(binding["payload"]["sha256"]==row["policySha256"] and info["policyKey"] in admitted["receipt"]["writeSet"],
                             "Weights not bound to admitted journal entry")
                        proof=proof_for_training(read,info,policy)
                        need([(t["sha"],t["exit"],t["rewards"]) for t in proof]==[(t["sha"],t["exit"],t["rewards"]) for t in original["training"]],
                             "Different initial training")
                        policies[b]={**{k:v for k,v in info.items() if k!="directory"},"contentSha256":row["policySha256"]}
                    need(policies[b]["contentSha256"]==row["policySha256"] and (not exact or row["policySha256"]==original["policies"][b]["contentSha256"]),
                         "Lower policy changed")
                    expected=dict(sha=sha,trace=row["traceSha256"],request=row["requestSha256"],response=row["responseSha256"],
                                  wire=row["wireRequest"],wireReply=row["wireResponse"],execution=trace["executionId"],plan=row["planSha256"],
                                  event=row["eventSha256"],policy=row["policySha256"],head=info["head"],chosen=row["chosen"],prediction=row["prediction"]=="1")
                    verify_native_read(read,info,policy,row,expected,g,report["pid"])
                    if mode=="requested" and c["previous"]:
                        old=archive[sha,g,b]
                        need((old["prediction"],old["chosen"])==(expected["prediction"],expected["chosen"]),"Historical goal-bound control differs")
                    event[b]={"pass":expected["prediction"],"chosen":row["chosen"],"trace":row["traceSha256"],
                              "request":row["requestSha256"],"executionId":trace["executionId"]}
            for c,event in zip(cases,events,strict=True):c["conditions"].append(event)
    need(len(executions)==384 and len(pids)==12 and len(parents)==1 and parents.isdisjoint(pids),"Missing fresh lower read")
    scores,effects,gate=all_scores(cases)
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#","gates":{"@container":"@list"}},"@id":NS+"experiment","@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+p} for p in (PROTOCOL,FRESH,LOWER_PIN,REPORT)],"sourceRevision":REV,
            "exactArchive":exact,"workerSha256":spec["workerSha256"],"historicalBuild":history,
            "sources":{p:digest((HERE/p).read_bytes()) for p in ("syntax_scope.py","syntax_scope_results.py","structural-syntax.mjs","lower-goal-probe.mjs")},
            "typescript":"5.9.3","nodeVersion":"v24.20.0","actualLowerCalls":384,"syntaxChecks":64,"freshWorkers":12,
            "newModelCalls":0,"newPolicyAdmissions":0,"sharedWrites":0,"policies":policies,"sourcesEvaluated":cases,"scores":scores,"contrasts":effects,
            "criterion":{"owner":{"@id":"bhgman:trinity:son"},"observer":{"@id":"bhgman:trinity:spirit"},**gate}}
