"""Independently replay the 5-dimensional ridge scores and reconcile both goals for every file."""
import math

from export_feature import BRANCHES, solve
from goal_conditioning import GOALS, compare, populations, schedule
from syntax_goal import need


def reconcile(data,prepared):
    warm,fit,imports,exports,node,truth,_=prepared
    runs={(r["arm"],r["block"]):r for r in data["runs"]}
    need(len(runs)==len(data["runs"])==9,"Wrong number of processes")
    base=runs["base","warm"]
    need(base["phase"]=="warm" and base["start"]["revision"]==0 and base["end"]["revision"]==8,"Invalid common learning")
    outputs={}
    facts={i["sha"]:i for i in data["inputs"]}
    need(len(facts)==len(data["inputs"])==len(truth)==59,"Wrong input population")
    for partition,rows in (("warm",warm),("fit",fit),("import",imports),("previous-export",exports),("previous-node",node)):
        for r in rows:
            observed=facts[r["sha"]]
            need(observed["partition"]==partition and observed["recording"]==r["recording"] and
                 all(observed[k]==r[k] for k in ("inside","directFunction","exportInCjs")) and
                 all(observed[g]==truth[r["sha"]][g] for g in GOALS),"Wrong partition, input or oracle")
            if partition!="warm":
                need(all(observed[b]==(r["forecasts"][b]["prediction"]=="1") for b in BRANCHES),"Wrong fixed comparator")
    all_ids=set()
    for arm in ("masked","aware"):
        stats={b:([[int(i==j) for j in range(5)] for i in range(5)],[0]*5,[]) for b in BRANCHES}
        last=base["start"]
        sched=schedule(fit)
        splits=[(base,[(r,"commonjs") for r in warm]),(runs[arm,"fit0"],sched[:16]),(runs[arm,"fit1"],sched[16:])]
        evaluation=imports+exports+node
        for goal in GOALS:
            splits.append((runs[arm,goal],[(r,goal) for r in evaluation]))
        for run,items in splits:
            phase=run["phase"];audit=phase=="audit";rev=last["revision"];parent=last["policySha256"]
            need(run["start"]==last and len(items)==len(run["rows"]),"Invalid fork or readback")
            for h,(r,g) in zip(run["rows"],items,strict=True):
                xs=[1,r["exportInCjs"],r["inside"],0 if phase=="warm" else r["directFunction"],
                    (1 if g=="module" else -1) if arm=="aware" and phase!="warm" else 0]
                need(h["values"]==xs and (h["sha"],h["requestedGoal"],h["revision"],h["policy"])==(r["sha"],g,rev,parent),
                     "Features, requested goal, source or parent changed")
                scores={}
                for b,(a,y,_) in stats.items():
                    scores[b]=sum(v*w for v,w in zip(xs,solve(a,y),strict=True))
                    if not audit:scores[b]+=math.sqrt(sum(v*w for v,w in zip(xs,solve(a,xs),strict=True)))
                actual={s["candidateId"]:s["score"] for s in h["scores"]}
                chosen=h["slots"][0]["branch"] if phase=="fit" else h["branch"]
                need(set(scores)==set(actual) and all(math.isclose(scores[b],actual[b],rel_tol=1e-10,abs_tol=1e-10)
                     for b in BRANCHES) and scores[chosen]>=max(scores.values())-1e-10,"Scores differ from historical observations")
                if phase=="fit":need(len(h["slots"])==2 and {s["branch"] for s in h["slots"]}==set(BRANCHES),"Lost complementary exposure")
                for s in h.get("slots",[h]):
                    b=s["branch"];source=r["forecasts"][b]
                    need((s["prediction"],s["lowerTrace"])==(source["prediction"],source["trace"]),"Foreign response")
                    if phase=="fit":
                        need(s["executionId"] not in all_ids,"Reused upper execution")
                        all_ids.add(s["executionId"])
                    if audit:continue
                    reward=int((s["prediction"]=="1")==truth[r["sha"]][g])
                    need(s["reward"]==reward and h["observedPass"]==truth[r["sha"]][g] and h["oracle"]==g,"Wrong goal feedback")
                    a,y,receipts=stats[b]
                    receipts.append(h["feedback"])
                    for i,v in enumerate(xs):
                        y[i]+=reward*v
                        for j,z in enumerate(xs):a[i][j]+=v*z
                if not audit:
                    parent=h["successor"];rev+=1
            need((run["end"]["revision"],run["end"]["policySha256"],run["end"]["visits"])==
                 (rev,parent,[len(stats[b][2]) for b in BRANCHES]),"Policy successor does not match")
            if audit:need(run["end"]==last,"Evaluation wrote the journal")
            else:
                need(run["end"]["feedbackSha256"]==run["rows"][-1]["feedback"],"Feedback not admitted")
                last=run["end"]
            if audit:outputs[arm,items[0][1]]=run
        # A masked goal cannot change the selector for the same source.
        if arm=="masked":
            for a,b in zip(outputs[arm,"commonjs"]["rows"],outputs[arm,"module"]["rows"],strict=True):
                need(a["branch"]==b["branch"] and a["scores"]==b["scores"],"Goal reached masked selector")
    cal,scores,pairs,passed=compare(outputs,fit,populations(imports,exports,node),truth)
    need((cal,scores,pairs,passed)==(data["baselines"],data["scores"],data["contrasts"],data["criterion"]["pass"]),
         "Preregistered baseline, paired score or decision differs")
    need(len(all_ids)==data["matchedSlots"]==128 and data["upperWrites"]==72 and data["auditReads"]==140 and
         data["syntaxChecks"]==118 and data["modelCalls"]==data["sharedWrites"]==0,"Incorrect execution counts")
