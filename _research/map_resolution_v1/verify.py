"""Verify public case-level results, optionally against the original Parquet, with no private W store."""
import argparse
import copy
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
import unicodedata

HERE=Path(__file__).resolve().parent
P=json.loads((HERE/"protocol.jsonld").read_bytes())
L=json.loads((HERE/"cohort.json").read_bytes())
NS="urn:hswm:map-resolution:v1:"


def digest(raw):return hashlib.sha256(raw).hexdigest()


def need(condition,message):
    if not condition:raise ValueError(message)


def coords(xs):return {(r["doc"],r["sentence"]) for r in xs}


def check_public(d):
    need(d["protocolSha256"]==digest((HERE/"protocol.jsonld").read_bytes()) and d["cohortSha256"]==digest((HERE/"cohort.json").read_bytes()),"wrong source cut")
    need(d["criteriaOwner"]==P["criteriaOwner"] and d["observationRole"]==P["observationRole"] and d["modelCalls"]==d["sharedWrites"]==0,"wrong scope")
    cases=d["auditCases"]
    selected=[c for c in L["cases"] if c["split"]=="audit"]
    need(len(selected)==len(cases)==64 and len(d["executionPins"])>0,"missing cohort or kernel binding")
    train=[c["caseId"] for c in L["cases"] if c["split"]=="train"]
    need([u["caseId"] for u in d["updates"]]==train,"training population changed")
    parent=d["nativeStarts"]["frozen"]["policySha256"]
    for i,u in enumerate(d["updates"],1):
        need(u["nextRevision"]==i and u["prior"]==parent and u["reward"]==int(bool(u["required"]) and coords(u["required"])<=coords(u["references"])),"feedback changed")
        need(u["prov:generated"]["@id"]=="urn:sha256:"+u["successor"] and u["prov:used"]["@id"]=="urn:sha256:"+parent,"feedback provenance changed")
        parent=u["successor"]
    need(parent==d["nativeStarts"]["learned"]["policySha256"] and d["isolatedUpdates"]==24,"reopened state mismatch")
    arms=tuple(P["arms"])+("frozen","learned")
    by_id={}
    for case, lock in zip(cases,selected,strict=True):
        need(case["caseId"]==lock["caseId"] and case["questionSha256"]==lock["questionSha256"] and case["sourceSha256"]["@list"]==lock["sourceSha256"],"case binding changed")
        required=coords(case["required"]); group={r["condition"]:r for r in case["reads"]}
        need(len(case["reads"])==len(group)==len(arms) and set(group)==set(arms),"missing or duplicate condition")
        by_id[case["caseId"]]=group
        for arm,r in group.items():
            actual=r["executed"]; map_arm="title" if actual=="full" else actual
            need(actual in P["arms"] and r["mapSha256"]==lock["maps"][map_arm] and (arm not in P["arms"] or arm==actual),"misbound map")
            if arm in ("frozen","learned"):
                need(actual in P["wArms"] and r["policySha256"]==d["nativeStarts"][arm]["policySha256"]
                     and r["usedPolicy"]["@id"]=="urn:sha256:"+r["policySha256"] and
                     r["policyRevision"]==d["nativeStarts"][arm]["revision"] and r["featureBytes"]==group["title"]["mapBytes"],"misbound W")
            else:need(r["featureBytes"]==0,"unexpected feature cost")
            got=coords(r["references"]); opened=set(r["opened"]); shortlist=set(r["shortlist"])
            need(len(opened)==len(r["opened"])<=(10 if actual=="full" else 2) and len(shortlist)<=2
                 and all(0<=i<10 for i in opened|shortlist) and len(got)==len(r["references"])<=3,"source/sentence budget")
            need([x["rank"] for x in r["references"]]==list(range(1,len(got)+1)) and {k for k,n in got}<=opened&shortlist,"unread reference")
            complete=bool(required) and required<=got
            f1=2*len(got&required)/(len(got)+len(required)) if got or required else 0
            need(r["complete"]==complete and r["exact"]==(bool(required) and got==required) and r["goldSize"]==len(required) and math.isclose(r["f1"],f1)
                 and r["documentComplete"]==(bool(required) and {k for k,n in required}<=opened&shortlist),"independent per-case grade mismatch")
            need(r["featureBytes"]+r["mapBytes"]+r["sourceBytes"]==r["readBytes"]<=65536,"incorrect input cost")
        need(group["lead"]["mapBytes"]==group["rotated"]["mapBytes"],"non-matched shuffled map")
    from grade import recompute
    initial={"config":{"alpha":P["alpha"]},"arms":[{"candidateId":a,"a":[[int(i==j) for j in range(3)] for i in range(3)],"b":[0,0,0]} for a in P["wArms"]]}
    fitted=copy.deepcopy(initial)
    for u in d["updates"]:
        x=u["features"]
        need(recompute(fitted,x,"EXPLORE",u["scores"])==u["arm"],"public fitted route disagrees with the registered kernel")
        arm=next(a for a in fitted["arms"] if a["candidateId"]==u["arm"])
        arm["a"]=[[v+x[i]*x[j] for j,v in enumerate(row)] for i,row in enumerate(arm["a"])]
        arm["b"]=[v+x[i]*u["reward"] for i,v in enumerate(arm["b"])]
    for r in by_id.values():
        for name,policy in [("learned",fitted),("frozen",initial)]:
            read=r[name];need(recompute(policy,read["features"],"EXPLOIT",read["scores"])==read["executed"],"public restart ranking differs")
    need(len(d["totals"])==6 and {t["condition"] for t in d["totals"]}==set(arms),"condition total identity")
    for total in d["totals"]:
        rows=[group[total["condition"]] for group in by_id.values()]
        for key in ("complete","exact","documentComplete","readBytes","returnedBytes"):
            need(total[key]==sum(r[key] for r in rows),"total differs: "+key)
        need(total["cases"]==len(rows) and math.isclose(total["macroF1"],sum(r["f1"] for r in rows)/len(rows)),"aggregate mismatch")
        need(total["diagnoses"]==dict(Counter(r["diagnosis"] for r in rows)) and total["routes"]==dict(Counter(r["executed"] for r in rows)),"diagnosis/route totals differ")
    targets={("lead","title"),("lead","rotated"),("full","lead"),("learned","frozen"),("learned","title"),("learned","lead")}
    deltas={}
    for c in d["contrasts"]:
        a,b=c["treatment"],c["control"]
        gains=[i for i,rows in by_id.items() if rows[a]["complete"] and not rows[b]["complete"]]
        losses=[i for i,rows in by_id.items() if rows[b]["complete"] and not rows[a]["complete"]]
        g,l=len(gains),len(losses)
        need((a,b) in targets and (a,b) not in deltas and c["gains"]==gains and c["losses"]==losses and
             (c["gained"],c["lost"],c["same"],c["net"])==(g,l,len(by_id)-g-l,g-l),"wrong paired contrast")
        p=min(1.0,2*sum(math.comb(g+l,j) for j in range(min(g,l)+1))/(2**(g+l)))
        need(math.isclose(c["twoSidedSignP"],p),"wrong descriptive sign test")
        deltas[a,b]=g-l
    need(d["mapGate"] in ("HOLD","RETAIN_FOR_REPLICATION") and d["wGate"] in ("HOLD","RETAIN_FOR_REPLICATION"),"unknown decision")
    need(set(deltas)==targets and (d["mapGate"]=="RETAIN_FOR_REPLICATION")==all(deltas["lead",b]>=4 for b in ("title","rotated"))
         and (d["wGate"]=="RETAIN_FOR_REPLICATION")==all(deltas["learned",b]>=2 for b in ("title","lead")),"wrong predeclared decision")
    return by_id


def verify_source(d,path):
    import pyarrow.parquet as pq
    need(digest(path.read_bytes())==P["sha256"],"different original Parquet")
    compact=lambda value:json.dumps(value,ensure_ascii=False,separators=(",",":")).encode()
    fold=lambda s:unicodedata.normalize("NFC",s).casefold()
    rows=[]
    for batch in pq.ParquetFile(path).iter_batches(batch_size=128,columns=["id","question","context"]):
        for row in batch.to_pylist():
            ctx=row["context"];titles=ctx["title"];texts=ctx["sentences"]
            if (re.search(P["questionPattern"],row["question"],re.I) and len(titles)==len(texts)==len(set(map(fold,titles)))==10
                    and all(n.strip() and ss and ss[0].strip() for n,ss in zip(titles,texts))):
                rows.append(row)
    need(len(rows)==L["eligibleBeforeDisjointFilter"],"blind eligibility changed")
    rows.sort(key=lambda r:digest((P["caseOrderSalt"]+"/"+r["id"]).encode()))
    selected={};seen=set();questions=set()
    for row in rows:
        titles=set(map(fold,row["context"]["title"]));q=fold(row["question"])
        if titles & seen or q in questions:continue
        selected[row["id"]]=row;seen.update(titles);questions.add(q)
        if len(selected)==88:break
    need(list(selected)==[r["caseId"] for r in L["cases"]],"blind cohort/order differs")
    labels={}
    for batch in pq.ParquetFile(path).iter_batches(batch_size=128,columns=["id","supporting_facts"]):
        for row in batch.to_pylist():
            if row["id"] in selected:labels[row["id"]]=row["supporting_facts"]
    from retrieval import selector
    rank=selector()
    alternatives={r["caseId"]:r for r in d["postHocTraining"]["cases"]}
    need(len(alternatives)==len(d["postHocTraining"]["cases"])==24,"incomplete post-hoc cohort")
    measured={r["caseId"]:r for r in [*d["updates"],*d["auditCases"]]}
    for lock in L["cases"]:
        id_=lock["caseId"];row=selected[id_];data=measured[id_]
        docs=sorted(zip(row["context"]["title"],row["context"]["sentences"],strict=True),key=lambda x:digest((id_+"/"+x[0]).encode()))
        pointers=[digest(compact({"title":name,"sentences":ss})) for name,ss in docs]
        need(pointers==lock["sourceSha256"] and digest(row["question"].encode())==lock["questionSha256"],"upstream source coordinate differs")
        titles=[name for name,ss in docs]
        facts=labels[id_]
        gold={(titles.index(name) if name in titles else -1,n) for name,n in zip(facts["title"],facts["sent_id"],strict=True)}
        need(gold==coords(data["required"]),"public required set is not the original annotation")
        maps={}
        for arm in ("title","lead","rotated"):
            rep=[[name,pointers[i]] for i,(name,ss) in enumerate(docs)]
            if arm!="title":
                for i,entry in enumerate(rep):entry.append(docs[(i+int(arm=="rotated"))%len(docs)][1][0])
            maps[arm]=compact(rep)
            need(digest(maps[arm])==lock["maps"][arm],"map is not the declared upstream transform")
        def rerank(arm):
            view=[title if arm=="title" else title+"\n"+(" ".join(ss) if arm=="full" else docs[(i+int(arm=="rotated"))%len(docs)][1][0])
                  for i,(title,ss) in enumerate(docs)]
            selected_docs=rank(row["question"],"",view,P["openBudget"])["source_only"]
            pool=[(i,n) for i in selected_docs for n in range(len(docs[i][1]))]
            order=rank(row["question"],"",[titles[i]+"\n"+docs[i][1][n] for i,n in pool],P["sentenceBudget"])["source_only"]
            return selected_docs,[pool[i] for i in order]
        if lock["split"]=="train":
            _,refs=rerank(data["arm"])
            other=alternatives[id_]
            need(other["otherArm"]==({"title":"lead","lead":"title"}[data["arm"]]) and other["originalArm"]==data["arm"] and
                 other["observedReward"]==data["reward"] and refs==[(x["doc"],x["sentence"]) for x in data["references"]] and
                 other["otherComplete"]==(bool(gold) and gold<=set(rerank(other["otherArm"])[1])),"training references differ from both upstream routes")
        else:
            ranks={arm:rerank(arm) for arm in P["arms"]}
            for result in data["reads"]:
                selected_docs,refs=ranks[result["executed"]]
                if result["status"]=="RETURNED":
                    need(selected_docs==result["shortlist"] and refs==[(x["doc"],x["sentence"]) for x in result["references"]],
                         "source-based retrieval differs from published ranking")
                opened=result["opened"]; map_arm="title" if result["executed"]=="full" else result["executed"]
                nbytes=sum(len(compact({"title":docs[i][0],"sentences":docs[i][1]})) for i in opened)
                need(nbytes==result["sourceBytes"] and len(maps[map_arm])==result["mapBytes"],"reported bytes do not match original text")
                need(sum(len(docs[x["doc"]][1][x["sentence"]].encode()) for x in result["references"])==result["returnedBytes"],"citation byte mismatch")
    return len(selected)


def verify_rdf(raw, d):
    from pyshacl import validate
    from rdflib import Graph, Literal, Namespace, URIRef
    g=Graph().parse(data=raw,format="json-ld");shapes=Graph().parse(HERE/"shapes.ttl",format="turtle");m=Namespace(NS)
    def conforms():return validate(g,shacl_graph=shapes)[0]
    need(conforms(),"SHACL profile failed")
    rows=list(g.query((HERE/"map-effects.rq").read_text()))
    got={(str(t),str(c)):(int(n),int(w),int(l),int(s)) for t,c,n,w,l,s in rows}
    need(got=={(x["treatment"],x["control"]):(64,x["gained"],x["lost"],x["same"]) for x in d["contrasts"]},"RDF case intersection mismatch")
    contrast=URIRef(d["contrasts"][0]["@id"])
    read=URIRef(d["auditCases"][0]["reads"][0]["@id"])
    for subject,prop,new in [(contrast,m.controlCondition,g.value(contrast,m.treatmentCondition)),(read,m.readBytes,Literal(65537)),(m.run,m.modelCalls,Literal(1))]:
        old=g.value(subject,prop,any=False);need(old is not None and old!=new,"invalid negative test")
        g.set((subject,prop,new));need(not conforms(),"corrupt graph accepted");g.set((subject,prop,old))
    return {"triples":len(g),"comparisons":len(rows),"refusedMutations":3}


def replay_signature(d):
    # Execution IDs, observation timestamps in traces, and learned content addresses change on a fresh run.
    # Keep allocation, reward, features, scores, complete source/rank/cost records and evaluation labels.
    updates=[{k:u[k] for k in ("caseId","arm","nextRevision","features","scores","required","references","reward")} for u in d["updates"]]
    cases=[]
    for c in d["auditCases"]:
        reads=[{k:v for k,v in r.items() if k not in ("policySha256","usedPolicy","traceSha256","wireSha256")} for r in c["reads"]]
        cases.append({**c,"reads":reads})
    public={"protocol":d["protocolSha256"],"cohort":d["cohortSha256"],"initialW":d["nativeStarts"]["frozen"]["policySha256"],
            "updates":updates,"auditCases":cases,"totals":d["totals"],"contrasts":d["contrasts"],"postHocTraining":d["postHocTraining"],
            "mapGate":d["mapGate"],"wGate":d["wGate"]}
    return digest(json.dumps(public,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode())


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("packet",type=Path);p.add_argument("--parquet",type=Path)
    p.add_argument("--other-runs",type=Path,nargs="+",help="fresh grade.py reports to compare by case, action, score, reward and cost")
    args=p.parse_args()
    raw=args.packet.read_bytes();need(digest(raw)==args.packet.stem,"public receipt hash mismatch")
    data=json.loads(raw);groups=check_public(data)
    result={"receiptSha256":args.packet.stem,"protocolSha256":data["protocolSha256"],"auditCases":len(groups),"reads":sum(map(len,groups.values()))}
    if args.other_runs:
        sig=replay_signature(data)
        all_runs=[data,*[json.loads(path.read_bytes()) for path in args.other_runs]]
        need(all(replay_signature(d)==sig for d in all_runs),"repeated case choice, numerical or cost result differs")
        keys=[d["updates"][0]["traceSha256"] for d in all_runs]
        need(len(set(keys))==len(keys),"duplicate run used as replication")
        result.update(runCount=len(keys),functionalResultSha256=sig,firstTrainingTraceSha256=keys)
    if args.parquet:result["upstreamCasesVerified"]=verify_source(data,args.parquet)
    else:result.update(verify_rdf(raw,data))
    print(json.dumps(result,indent=2))
