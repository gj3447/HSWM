"""Reconcile the sealed blind selections with original source references, W lineage, and independent audit annotations."""
import argparse
from collections import Counter
import json
import math
import re
from pathlib import Path
from retrieval import HERE, PROTOCOL, encode, load, require, retrieve, score, selector, sha

NS = "urn:hswm:map-resolution:v1:"
ARMS = [*PROTOCOL["arms"],"frozen","learned"]


def pinned(path, expected):
    raw=path.read_bytes()
    require(sha(raw)==expected,"source digest differs: "+path.name)
    return json.loads(raw)


def sign_p(gained,lost):
    n=gained+lost
    return min(1,2*sum(math.comb(n,k) for k in range(min(gained,lost)+1))/(2**n))


def grounded(blind, case, selected, oracle):
    local=load(blind/case["id"]/"case.json")
    require(local==case and selected["caseId"]==case["id"],"mixed case")
    arm=selected["arm"]; entries=pinned(blind/case["id"]/(("title" if arm=="full" else arm)+".json"),selected["mapSha256"])
    keys=[e[1] for e in entries]
    opened=selected["opened"]; returned=selected["returned"]
    require(len(set(opened))==len(opened) and set(opened)<=set(keys),"duplicate or unavailable source")
    require(len(opened)<= (PROTOCOL["documents"] if arm=="full" else PROTOCOL["openBudget"]),"document budget exceeded")
    require(len({tuple(r) for r in returned})==len(returned)<=PROTOCOL["sentenceBudget"],"sentence budget exceeded")
    require(selected["priorBytes"]+selected["mapBytes"]+selected["sourceBytes"]==selected["totalReadBytes"]<=PROTOCOL["maximumReadBytes"],"byte budget exceeded")
    require(selected["mapBytes"]==len(encode(entries)),"map cost differs")
    docs={key:pinned(blind/"objects"/key,key) for key in opened}
    require(sum((blind/"objects"/k).stat().st_size for k in docs)==selected["sourceBytes"],"open cost differs")
    require(all(doc in selected["shortlist"] and doc in docs and 0<=n<len(docs[doc]["sentences"]) for doc,n in returned),"citation was not read")
    require(sum(len(docs[doc]["sentences"][n].encode()) for doc,n in returned)==selected["returnedTextBytes"],"returned text cost differs")
    return score(selected,oracle)


def linear(pred, rhs):
    """Independent pivoted elimination for the three-dimensional ridge read."""
    n=len(rhs); a=[list(row)+[b] for row,b in zip(pred,rhs,strict=True)]
    for j in range(n):
        k=max(range(j,n),key=lambda i:abs(a[i][j]))
        a[j],a[k]=a[k],a[j]
        require(abs(a[j][j])>1e-12,"singular policy state")
        pivot=a[j][j]; a[j]=[x/pivot for x in a[j]]
        for i in range(n):
            if i!=j:
                scale=a[i][j]; a[i]=[x-scale*y for x,y in zip(a[i],a[j],strict=True)]
    return [row[-1] for row in a]


def recompute(policy, values, mode, scores):
    dot=lambda x,y:sum(a*b for a,b in zip(x,y,strict=True))
    for arm, actual in zip(policy["arms"],scores,strict=True):
        mean=dot(values,linear(arm["a"],arm["b"]))
        bonus=policy["config"]["alpha"]*math.sqrt(dot(values,linear(arm["a"],values))) if mode=="EXPLORE" else 0
        require(actual["candidate"]==arm["candidateId"] and math.isclose(actual["mean"],mean,abs_tol=1e-10)
                and math.isclose(actual["score"],mean+bonus,abs_tol=1e-10),"independent ridge read differs")
    return max(scores,key=lambda row:row["score"])["candidate"]


def native(store, result, case_lookup, blind, training_labels=None):
    def obj(pin): return pinned(store/"objects"/pin,pin)
    prior=result["start"]["policySha256"]; revision=result["start"]["revision"]
    checks=[]
    for row in result["rows"]:
        case=row["caseId"]; selected=row["toolResult"]
        require(row["revision"]==revision and row["policySha256"]==prior, "native parent/reuse mismatch")
        trace=obj(row["traceSha256"]); req=obj(trace["requestContent"]["sha256"]); sel=req["assembly"]["selection"]
        require(trace["transport"]["request"]["sha256"]==row["wireSha256"] and
                obj(row["wireSha256"])["messages"][0]["content"]==req["prompt"],"native wire mismatch")
        event=json.loads(req["assembly"]["payload"]["event"]); c=case_lookup[case]
        require(event["caseId"]==case and event["questionSha256"]==sha(c["question"].encode()) and event["coarseMapSha256"]==c["maps"]["title"],"wrong native event")
        require(event["values"]==sel["features"]["values"]==row["values"] and row["arm"]==sel["candidateId"]==selected["arm"]
                and sel["policyKey"]["revisionId"]==revision and sel["policyContent"]["sha256"]==prior,"wrong executed policy or tool")
        require(sel["scores"] and row["scores"]==[{"candidate":s["candidateId"],"mean":s["mean"],"score":s["score"]} for s in sel["scores"]],"wrong policy scores")
        reply=obj(trace["transport"]["response"]["sha256"])
        prediction=json.loads(reply["choices"][0]["message"]["content"])
        require(prediction["prediction"]==trace["prediction"] and json.loads(trace["prediction"])==selected["returned"]
                and prediction["uncertainty"]=="local-tool-output:"+sha(encode(selected)),"tool return changed")
        policy=obj(prior)
        title_map=pinned(blind/case/"title.json",c["maps"]["title"])
        words=lambda text:re.findall(r"[a-z0-9]+",text.lower())
        question=" "+" ".join(words(c["question"]))+" "
        hits=sum(bool(words(title)) and (" "+" ".join(words(title))+" ") in question for title,_ in title_map)
        values=[1,min(len(words(c["question"]))/32,1),min(hits/2,1)]
        require(values==row["values"] and policy["config"]["featureNames"]==PROTOCOL["features"] and policy["config"]["alpha"]==PROTOCOL["alpha"],"undeclared routing feature")
        require(row["mode"]==("EXPLORE" if training_labels is not None else "EXPLOIT")
                and recompute(policy,values,row["mode"],row["scores"])==row["arm"],"chosen action differs from recomputed scores")
        if training_labels is not None:
            outcome=obj(row["feedbackSha256"]);obs=obj(row["observationSha256"])
            require(outcome["observed"]==row["observationSha256"] and obs["trace"]==outcome["traceContent"]["sha256"]==row["traceSha256"]
                    and obs["caseId"]==case and obs["selectedArm"]==row["arm"] and obs["returned"]==selected["returned"]
                    and obs["trainingFacts"]==training_labels[case] and obs["criterion"]==PROTOCOL["trainingReward"]
                    and int(score(selected,training_labels[case])["complete"])==obs["reward"]==row["reward"]==outcome["reward"],"misassigned training reward")
            successor=obj(row["successorSha256"])
            require(successor["feedbackSha256"]==row["feedbackSha256"],"successor missing observed feedback")
            arm, = (a for a in policy["arms"] if a["candidateId"]==row["arm"])
            arm["observations"]+=1
            arm["a"]=[[x+values[i]*values[j] for j,x in enumerate(line)] for i,line in enumerate(arm["a"])]
            arm["b"]=[x+row["reward"]*values[i] for i,x in enumerate(arm["b"])]
            policy["feedbackSha256"]=row["feedbackSha256"]
            require(policy==successor,"reconstructed native successor differs")

            checks.append({"@id":NS+"update-"+str(revision+1),"@type":"Update","caseId":case,"arm":row["arm"],
                           "prov:used":{"@id":"urn:sha256:"+prior},"prov:generated":{"@id":"urn:sha256:"+row["successorSha256"]},
                           "prior":prior,"successor":row["successorSha256"],"nextRevision":revision+1,"reward":row["reward"],
                           "features":row["values"],"traceSha256":row["traceSha256"],"observationSha256":row["observationSha256"],
                           "feedbackSha256":row["feedbackSha256"]})
            prior=row["successorSha256"];revision+=1
    require(result["end"]["revision"]==revision and result["end"]["policySha256"]==prior,"final policy differs")
    return checks


def grade(data,out):
    lock=load(HERE/"cohort.json");sealed=load(out/"sealed.json")
    require(load(data/"cohort.json")==lock and lock["protocolSha256"]==sha((HERE/"protocol.jsonld").read_bytes())==sealed["protocolSha256"],"different protocol/cohort")
    for path,pin in sealed.get("implementation",{}).items():
        require(sha((HERE.parents[1]/path).read_bytes())==pin,"runtime or selector differs from sealed measurement: "+path)
    cases=pinned(data/"blind/cases.json",sealed["blindManifestSha256"])
    require(sealed["blindManifestSha256"]==lock["blindManifestSha256"],"blind cases changed")
    artifacts={name:pinned(out/name,pin) for name,pin in sealed["files"].items()}
    train=artifacts["trained-train.json"];frozen=artifacts["frozen-audit.json"];learned=artifacts["trained-audit.json"]
    require(train["start"]==frozen["start"]==frozen["end"] and train["end"]==learned["start"]==learned["end"] and
            len({r["pid"] for r in (train,learned,frozen)})==3 and len({r["parent"] for r in (train,learned,frozen)})==1,"process or partition mismatch")
    train_ids=[c["id"] for c in cases if c["split"]=="train"];audit_ids=[c["id"] for c in cases if c["split"]=="audit"]
    require(train_ids==[r["caseId"] for r in train["rows"]] and audit_ids==[r["caseId"] for r in frozen["rows"]]==[r["caseId"] for r in learned["rows"]],
            "incorrect case schedule")
    train_gold=pinned(data/"grades/train.json",lock["goldSha256"]["train"])
    audit_gold=pinned(data/"grades/audit.json",lock["goldSha256"]["audit"])
    by_id={c["id"]:c for c in cases}
    for row in train["rows"]: grounded(data/"blind",by_id[row["caseId"]],row["toolResult"],train_gold[row["caseId"]])
    updates=native(out/"trained",train,by_id,data/"blind",train_gold)
    manifests={c["caseId"]:c for c in lock["cases"]}
    for update,row in zip(updates,train["rows"],strict=True):
        cid=update["caseId"];keys=manifests[cid]["sourceSha256"]
        update["required"]=[{"doc":keys.index(key) if key in keys else -1,"sentence":n} for key,n in sorted(set(map(tuple,train_gold[cid])))]
        update["references"]=[{"doc":keys.index(key),"sentence":n,"rank":i+1} for i,(key,n) in enumerate(row["toolResult"]["returned"])]
        update["scores"]=row["scores"]
    native(out/"frozen",frozen,by_id,data/"blind");native(out/"trained",learned,by_id,data/"blind")
    records={(r["caseId"],r["arm"]):(r,None) for r in artifacts["fixed.json"]}
    require(len(records)==len(artifacts["fixed.json"])==len(audit_ids)*4,"incomplete fixed arms")
    for name,report in (("frozen",frozen),("learned",learned)):
        for r in report["rows"]: records[r["caseId"],name]=(r["toolResult"],r)
    evidence=[]
    observed={}
    for c,locked in zip(cases,lock["cases"],strict=True):
        require((c["id"],c["split"],c["maps"],sha(c["question"].encode()))==(locked["caseId"],locked["split"],locked["maps"],locked["questionSha256"]),"cohort record differs")
        if c["split"]!="audit":continue
        id_=c["id"];keys=locked["sourceSha256"]
        def compact(ref):return [keys.index(ref[0]) if ref[0] in keys else -1,ref[1]]
        gold=audit_gold[id_]
        scored=[]
        for arm in ARMS:
            read, routing=records[id_,arm]
            truth=grounded(data/"blind",c,read,gold)
            if routing:
                fixed=records[id_,read["arm"]][0]
                require(read["priorBytes"]==records[id_,"title"][0]["mapBytes"],"missing W feature-map cost")
                if read["status"]==fixed["status"]=="RETURNED":
                    require(read["returned"]==fixed["returned"] and read["shortlist"]==fixed["shortlist"],"route did not execute chosen lookup")
            else:require(read["priorBytes"]==0,"fixed lookup has undeclared prior reads")
            failure=("complete" if truth["complete"] else "budget" if read["status"]!="RETURNED" else "empty-gold" if not gold
                     else "output-capacity" if truth["goldSize"]>PROTOCOL["sentenceBudget"] else "missing-document" if not truth["documentComplete"] else "sentence-ranking")
            r={"@id":NS+id_+"-"+arm,"@type":"Retrieval","condition":arm,"inCondition":{"@id":NS+"total-"+arm},"executed":read["arm"],"status":read["status"],
               "mapSha256":read["mapSha256"],"opened":[keys.index(key) for key in read["opened"]],
               "shortlist":[keys.index(key) for key in read["shortlist"]],"references":[{"doc":d,"sentence":s,"rank":i+1} for i,(d,s) in enumerate(map(compact,read["returned"]))],
               "mapBytes":read["mapBytes"],"sourceBytes":read["sourceBytes"],"featureBytes":read["priorBytes"],
               "readBytes":read["totalReadBytes"],"returnedBytes":read["returnedTextBytes"],"diagnosis":failure,**truth}
            if routing:r.update(usedPolicy={"@id":"urn:sha256:"+routing["policySha256"]},policySha256=routing["policySha256"],policyRevision=routing["revision"],features=routing["values"],scores=routing["scores"],traceSha256=routing["traceSha256"],wireSha256=routing["wireSha256"])
            scored.append(r);observed[id_,arm]=r
        require(observed[id_,"lead"]["mapBytes"]==observed[id_,"rotated"]["mapBytes"],"shuffle map is not byte-matched")
        evidence.append({"@id":NS+id_,"@type":"AuditCase","caseId":id_,"questionSha256":locked["questionSha256"],
                         "sourceSha256":{"@list":keys},"required":[{"doc":d,"sentence":s} for d,s in sorted(set(map(tuple,map(compact,gold))))],"reads":scored})
    totals=[]
    for arm in ARMS:
        group=[observed[id_,arm] for id_ in audit_ids]
        totals.append({"@id":NS+"total-"+arm,"@type":"Condition","condition":arm,"cases":len(group),
            **{k:sum(r[k] for r in group) for k in ("complete","exact","documentComplete","readBytes","returnedBytes")},
            "macroF1":sum(r["f1"] for r in group)/len(group),"diagnoses":dict(Counter(r["diagnosis"] for r in group)),
            "routes":dict(Counter(r["executed"] for r in group))})
    comparisons=[]
    for treatment,control in [("lead","title"),("lead","rotated"),("full","lead"),("learned","frozen"),("learned","title"),("learned","lead")]:
        gained=[i for i in audit_ids if observed[i,treatment]["complete"] and not observed[i,control]["complete"]]
        lost=[i for i in audit_ids if observed[i,control]["complete"] and not observed[i,treatment]["complete"]]
        comparisons.append({"@id":NS+treatment+"-vs-"+control,"@type":"PairedContrast","treatment":treatment,"control":control,
            "treatmentCondition":{"@id":NS+"total-"+treatment},"controlCondition":{"@id":NS+"total-"+control},
            "gained":len(gained),"lost":len(lost),"same":len(audit_ids)-len(gained)-len(lost),"gains":gained,"losses":lost,
            "net":len(gained)-len(lost),"twoSidedSignP":sign_p(len(gained),len(lost))})
    # Post-hoc measurement of the other training route. Nothing is admitted or sent back to the primary runs.
    alternatives=[]
    rank=selector()
    for row in train["rows"]:
        cid=row["caseId"]; other="lead" if row["arm"]=="title" else "title"
        alternative=retrieve(data/"blind",by_id[cid],other,rank,prior_bytes=row["toolResult"]["priorBytes"])
        truth=grounded(data/"blind",by_id[cid],alternative,train_gold[cid])
        alternatives.append({"caseId":cid,"originalArm":row["arm"],"observedReward":row["reward"],
                             "otherArm":other,"otherComplete":truth["complete"],"otherResultSha256":sha(encode(alternative))})
    delta={(c["treatment"],c["control"]):c["net"] for c in comparisons}
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#","opened":{"@container":"@list"},
                        "shortlist":{"@container":"@list"},"features":{"@container":"@list"}},"@id":NS+"run","@type":"prov:Activity",
        "prov:used":[{"@id":"urn:sha256:"+pin} for pin in [lock["protocolSha256"],PROTOCOL["sha256"],PROTOCOL["selectorSha256"]]],
        "criteriaOwner":PROTOCOL["criteriaOwner"],"observationRole":PROTOCOL["observationRole"],"protocolSha256":lock["protocolSha256"],
        "cohortSha256":sha((HERE/"cohort.json").read_bytes()),"sourceRevision":PROTOCOL["revision"],"scope":PROTOCOL["scope"],
        "buildCost":{"sourceBytes":lock["constructedSourceBytes"],"mapBytes":lock["constructedMapBytes"]},
        "modelCalls":0,"sharedWrites":0,"isolatedUpdates":len(updates),"nativeStarts":{"frozen":frozen["start"],"learned":learned["start"]},
        "workerWitness":"DISTINCT_CHILD_PIDS_SHARED_PARENT_EXACT_REOPENED_HEAD",
        "sealedOutputs":[{"file":name,"sha256":pin} for name,pin in sealed["files"].items()],
        "executionPins":[{"path":path,"sha256":pin} for path,pin in sealed.get("implementation",{}).items()],
        "nodeVersion":sealed.get("node"),"pythonVersion":sealed.get("python"),
        "analysisSha256":sha(Path(__file__).read_bytes()),"updates":updates,"auditCases":evidence,"totals":totals,"contrasts":comparisons,
        "postHocTraining":{"scope":"OTHER_ROUTE_MEASURED_AFTER_SEAL_NO_FEEDBACK","cases":alternatives},
        "mapGate":"RETAIN_FOR_REPLICATION" if all(delta["lead",c]>=PROTOCOL["mapMinimumNet"] for c in ("title","rotated")) else "HOLD",
        "wGate":"RETAIN_FOR_REPLICATION" if all(delta["learned",c]>=PROTOCOL["wMinimumNet"] for c in ("title","lead")) else "HOLD"}


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("data",type=Path);p.add_argument("output",type=Path)
    a=p.parse_args();print(json.dumps(grade(a.data,a.output),ensure_ascii=False,indent=2,allow_nan=False))
