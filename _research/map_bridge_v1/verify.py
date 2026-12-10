"""Audit public coordinates and policy/cue contrasts, optionally by replaying directly from original HotpotQA."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import re
import unicodedata
from run import OLD_PACKET, OLD_PIN, public_policies, score_w
from study import HERE, NS, OLD, PRIOR, PROGRAM, encode, fold, load, require, selector, sha
from grade import sign_p


def packet(path):
    raw=path.read_bytes();require(sha(raw)==path.stem,"wrong root digest")
    root=json.loads(raw);cases=[];parts=[raw];by_case={}
    for part in root["casePackets"]:
        pin=part["sha256"];require(re.fullmatch("[0-9a-f]{64}",pin) and part["firstOrdinal"]==len(cases)+1,"wrong case part order")
        data=(path.parent/(pin+".jsonld")).read_bytes();require(sha(data)==pin,"case part digest differs")
        body=json.loads(data);rows=body["@graph"]
        require(body["@context"]==root["@context"] and len(rows)==part["count"]==32,"case graph contract")
        for r in rows:by_case[r["caseId"]]=pin
        cases.extend(rows);parts.append(data)
    require(len(by_case)==len(cases)==128 and [r["@id"] for r in cases]==[r["@id"] for r in root["cases"]],"wrong case identities")
    return root,cases,parts,by_case


def summary(root,cases):
    lock=load(HERE/"cohort.json");prior=load(OLD_PACKET)
    require(sha(OLD_PACKET.read_bytes())==OLD_PIN and root["priorPolicies"]==prior["nativeStarts"],"wrong first-stage source")
    require(root["cohortSha256"]==sha((HERE/"cohort.json").read_bytes()) and root["protocolSha256"]==lock["protocolSha256"]==sha((HERE/"protocol.jsonld").read_bytes()),"wrong design")
    require(root["criteriaOwner"]==PROGRAM["criteriaOwner"] and root["observationRole"]==PROGRAM["observationRole"] and root["modelCalls"]==root["policyUpdates"]==0,"authority or execution scope")
    native=root["selectionOrigin"]=="NATIVE_REOPEN"
    require(native or root["selectionOrigin"]=="PUBLIC_NUMERICAL_REPLAY","unknown W origin")
    require({r["policy"] for r in root["readback"]}=={"frozen","learned"} and len(root["readback"])==2,"missing W process")
    for r in root["readback"]:
        state=prior["nativeStarts"][r["policy"]]
        require(r["reads"]==128*4 and r["revision"]==state["revision"],"W read count or revision differs")
        if native:require(r["observedHead"]==state["head"] and r["witness"]=="DISTINCT_CHILD_MATCHED_PARENT_AND_NATIVE_HEAD","wrong native readback")
        else:require("observedHead" not in r and r["witness"]=="NUMERICAL_RECONSTRUCTION_FROM_PUBLISHED_UPDATES","false native readback")
    obs={}; conditions={}; condition_set={p+"-"+m for p in PROGRAM["firstPolicies"] for m in PROGRAM["cueModes"]}
    for case,c in zip(cases,lock["cases"],strict=True):
        cid=case["caseId"];gold={(g["doc"],g["sentence"]) for g in case["required"]};docs={i for i,n in gold}
        require((cid,case["questionSha256"],case["sourceSha256"]["@list"])==(c["caseId"],c["questionSha256"],c["sourceSha256"]),"case from another cut")
        probes={x["@id"]:x for x in case["sourceReads"]}
        policies={x["policy"]:x for x in case["policies"]}
        require(len(probes)==len(case["sourceReads"]) and set(policies)=={"frozen","learned"} and len(case["policies"])==2,"read identity")
        entries=case["measurements"];names=[r["policy"]+"-"+r["cueMode"] for r in entries]
        require(len(entries)==len(condition_set) and set(names)==condition_set,"incomplete crossed case")
        for name,r in zip(names,entries,strict=True):
            lookup=probes[r["sourceRead"]["@id"]];p=r["policy"];mode=r["cueMode"]
            require(r["inCondition"]["@id"]==NS+name and lookup["mapSha256"]==c["maps"][lookup["map"]],"condition or map binding")
            added=0
            if p=="fixed-lead":require("policyRead" not in r and lookup["map"]=="lead","fixed lead changed")
            else:
                w=policies[p];state=prior["nativeStarts"][p]
                require(r["policyRead"]["@id"]==w["@id"] and lookup["map"]==w["selectedMap"] and w["revision"]==state["revision"]
                        and w["policySha256"]==state["policySha256"] and w["prov:used"]["@id"]=="urn:sha256:"+state["policySha256"],"wrong W")
                for pin in ("planSha256","eventSha256","decisionSha256"):
                    require(bool(re.fullmatch("[0-9a-f]{64}",w.get(pin,""))) if native else pin not in w,"native/replayed decision mixed")
                added=w["featureBytes"]
            opened=lookup["opened"];refs=lookup["references"];hit={(x["doc"],x["sentence"]) for x in refs}
            require(len(opened)==len(set(opened))<=2 and len(hit)==len(refs)<=3 and {i for i,n in hit}<=set(opened) and [x["rank"] for x in refs]==list(range(1,len(refs)+1)),"read or output budget")
            require(r["readBytes"]==added+lookup["mapBytes"]+lookup["sourceBytes"]<=65536,"false cost")
            require(r["complete"]==(bool(gold) and gold<=hit) and r["docComplete"]==(bool(gold) and docs<=set(opened))
                    and r["exact"]==(bool(gold) and hit==gold) and r["firstRelevant"]==(bool(opened) and opened[0] in docs)
                    and math.isclose(r["f1"],2*len(hit&gold)/(len(gold)+len(hit)) if gold or hit else 0),"wrong source grade")
            decision=lookup["decision"]
            require(r["changedSecond"]==bool(decision and decision["second"]!=decision["baselineSecond"]),"false change")
            if len(opened)==2: require(opened==[lookup["first"],decision["second"]],"wrong next read")
            obs[cid,name]=(r,lookup)
    ids=[c["caseId"] for c in cases]
    for total in root["conditions"]:
        name=total["condition"];require(name not in conditions and name in condition_set,"invalid condition aggregate")
        group=[obs[i,name] for i in ids];conditions[name]=total
        require(total["cases"]==len(group) and total["policy"]+"-"+total["cueMode"]==name,"aggregate cohort")
        for k in ("complete","exact","docComplete","firstRelevant","readBytes","changedSecond"):
            require(total[k]==sum(r[k] for r,s in group),"incorrect aggregate: "+k)
        require(math.isclose(total["macroF1"],sum(r["f1"] for r,s in group)/len(group)) and total["diagnoses"]==dict(Counter(r["diagnosis"] for r,s in group))
                and total["maps"]==dict(Counter(s["map"] for r,s in group)),"wrong aggregate classification")
    require(set(conditions)==condition_set,"missing totals")
    keys={(p+"-"+a,p+"-"+b) for p in PROGRAM["firstPolicies"] for a,b in (("body-cue","static"),("body-cue","lead-cue"),("body-cue","rotated-cue"),("lead-cue","static"))}
    keys.update({("learned-body-cue",p+"-body-cue") for p in ("fixed-lead","frozen")});net={}
    for row in root["contrasts"]:
        a,b=row["treatmentId"],row["controlId"]
        require((a,b) not in net and row["treatment"]["@id"]==NS+a and row["control"]["@id"]==NS+b,"ambiguous contrast")
        gains=[i for i in ids if obs[i,a][0]["complete"] and not obs[i,b][0]["complete"]]
        losses=[i for i in ids if obs[i,b][0]["complete"] and not obs[i,a][0]["complete"]]
        g,l=len(gains),len(losses);net[a,b]=g-l
        require(row["gains"]==gains and row["losses"]==losses and (row["gained"],row["lost"],row["same"],row["net"])==(g,l,len(ids)-g-l,g-l)
                and math.isclose(row["signP"],sign_p(g,l)),"contrast does not match actual cases")
    require(set(net)==keys,"missing registered contrast")
    gate=lambda ok:"RETAIN_FOR_REPLICATION" if ok else "HOLD"
    require(root["bridgeGate"]==gate(min(net["fixed-lead-body-cue","fixed-lead-"+m] for m in ("static","rotated-cue"))>=PROGRAM["bridgeMinimumNet"])
            and root["depthGate"]==gate(net["fixed-lead-body-cue","fixed-lead-lead-cue"]>=PROGRAM["depthMinimumNet"])
            and root["wGate"]==gate(min(net["learned-body-cue",p+"-body-cue"] for p in ("frozen","fixed-lead"))>=PROGRAM["transferMinimumNet"]),"wrong decision")
    return obs


def independent_decision(mode,docs,ranked,question):
    """Enumerate token windows in the opened sentence, then look up unique identifying aliases."""
    words=lambda text:list(re.finditer(r"[^\W_]+",text,re.UNICODE))
    norm=lambda m:unicodedata.normalize("NFC",m.group().casefold())
    names={}
    for i,(title,ss) in enumerate(docs):
        for spelling in {title,re.sub(r"\s*\([^()]*\)\s*$","",title)}:
            token=tuple(map(norm,words(spelling)))
            if token and (len(token)>1 or (len(token[0])>=4 and token[0] not in PROGRAM["singleTokenExclusions"])):
                names.setdefault(token,set()).add(i)
    names={k:next(iter(v)) for k,v in names.items() if len(v)==1};first,base=ranked[:2]
    lengths=sorted({len(alias) for alias in names},reverse=True)
    def candidates(text):
        seq=words(text);normalized=list(map(norm,seq))
        for start,m in enumerate(seq):
            for length in lengths:
                end=start+length
                if end>len(seq):continue
                target=names.get(tuple(normalized[start:end]))
                if target is None or target==first:continue
                stop=seq[end-1].end();lo=len(text[:m.start()].encode());raw=text[m.start():stop].encode()
                yield target,lo,lo+len(raw),sha(raw)
    out={"baselineSecond":base,"second":base,"reason":"STATIC","matches":[],"witness":None}
    if mode=="static":return out
    if any(i==base for i,*_ in candidates(question)):
        out["reason"]="QUESTION_NAMES_BASELINE";return out
    ss=docs[first][1];others=sorted(set(range(len(docs)))-{first});seen={}
    for n,text in enumerate(ss[:1] if mode=="lead-cue" else ss):
        for i,lo,hi,h in candidates(text):
            if i in seen:continue
            dest=others[(others.index(i)+1)%len(others)] if mode=="rotated-cue" else i
            seen[i]={"mentioned":i,"sentence":n,"startByte":lo,"endByte":hi,"fragmentSha256":h,"target":dest}
    out["matches"]=[seen[i] for i in sorted(seen)]
    if seen:
        best=min(seen.values(),key=lambda link:ranked.index(link["target"]))
        out.update(reason="MENTION",second=best["target"],witness=best)
    else:out["reason"]="NO_MENTION"
    return out


def source_check(path,cases,obs):
    import pyarrow.parquet as pq
    require(sha(path.read_bytes())==PROGRAM["datasetSha256"],"wrong original Parquet")
    previous={c["caseId"] for c in OLD["cases"]};pool={};blocked=set();questions=set();old_seen=set()
    file=pq.ParquetFile(path)
    for batch in file.iter_batches(batch_size=128,columns=["id","question","context"]):
        for r in batch.to_pylist():
            titles=r["context"]["title"];ss=r["context"]["sentences"];names=set(map(fold,titles))
            if r["id"] in previous:
                blocked.update(names);questions.add(fold(r["question"]));old_seen.add(r["id"])
            if (len(titles)==len(names)==len(ss)==10 and re.search(r"\b(films?|movies?)\b",r["question"],re.I)
                    and all(t.strip() and sentences and sentences[0].strip() for t,sentences in zip(titles,ss))):
                pool[r["id"]]=r
    require(previous==old_seen and len(blocked)==880,"prior exclusion set changed")
    # Historical diagnostic used the simple ASCII title-token rule before registering the Unicode resolver.
    misses=first_in=mentioned=0
    for c in load(OLD_PACKET)["auditCases"]:
        run=next(r for r in c["reads"] if r["condition"]=="lead")
        if run["diagnosis"]!="missing-document":continue
        misses+=1; first=run["shortlist"][0]; gold_docs={r["doc"] for r in c["required"]}
        if first not in gold_docs:continue
        first_in+=1; raw=pool[c["caseId"]]["context"]
        docs=sorted(zip(raw["title"],raw["sentences"],strict=True),key=lambda x:sha((c["caseId"]+"/"+x[0]).encode()))
        canonical=lambda text:" "+" ".join(re.findall("[a-z0-9]+",text.lower()))+" "
        source=canonical(" ".join(docs[first][1]))
        mentioned+=sum(canonical(re.sub(r"\s*\([^()]+\)\s*$","",docs[i][0])) in source for i in gold_docs-{first})
    require((misses,first_in,mentioned)==(48,25,16),"prior diagnostic was not reproduced")
    used=[]
    for id_ in sorted(pool,key=lambda i:sha((PROGRAM["cohortSalt"]+"/"+i).encode())):
        r=pool[id_];names=set(map(fold,r["context"]["title"]));q=fold(r["question"])
        if q in questions or names & blocked:continue
        used.append(id_);blocked.update(names);questions.add(q)
        if len(used)==128:break
    require(used==[c["caseId"] for c in cases],"fresh disjoint cohort differs")
    labels={};chosen_ids=set(used)
    for batch in file.iter_batches(batch_size=256,columns=["id","supporting_facts"]):
        labels.update({r["id"]:r["supporting_facts"] for r in batch.to_pylist() if r["id"] in chosen_ids})
    rank=selector();weights=public_policies(load(OLD_PACKET));references=0
    for c in cases:
        id_=c["caseId"];r=pool[id_];q=r["question"];ctx=r["context"]
        docs=sorted(zip(ctx["title"],ctx["sentences"],strict=True),key=lambda d:sha((id_+"/"+d[0]).encode()))
        titles=[d[0] for d in docs];payloads=[encode({"title":t,"sentences":s}) for t,s in docs];keys=list(map(sha,payloads))
        require(keys==c["sourceSha256"]["@list"] and sha(q.encode())==c["questionSha256"],"different raw source identity")
        gold={(titles.index(t) if t in titles else "absent-"+sha(t.encode()),n) for t,n in zip(labels[id_]["title"],labels[id_]["sent_id"],strict=True)}
        require(gold=={(g["doc"],g["sentence"]) for g in c["required"]},"different human annotation")
        maps={a:encode([[t,k] if a=="title" else [t,k,ss[0]] for k,(t,ss) in zip(keys,docs,strict=True)]) for a in ("title","lead")}
        for w in c["policies"]:
            x,means,pick=score_w(weights[w["policy"]],q,titles)
            require(w["selectedMap"]==pick and w["features"]==x and w["featureBytes"]==len(maps["title"]) and
                    all(math.isclose(means[s["candidate"]],s["score"],abs_tol=1e-10) for s in w["scores"]),"upstream W features or ranking differs")
        cache={}
        for policy in PROGRAM["firstPolicies"]:
            for mode in PROGRAM["cueModes"]:
                metric,p=obs[id_,policy+"-"+mode];resolution=p["map"]
                if (resolution,mode) not in cache:
                    views=[t if resolution=="title" else t+"\n"+ss[0] for t,ss in docs]
                    ranks=rank(q,"",views,len(docs))["source_only"]
                    decision=independent_decision(mode,docs,ranks,q);opened=[ranks[0],decision["second"]]
                    pool_refs=[(i,n) for i in opened for n in range(len(docs[i][1]))]
                    order=rank(q,"",[titles[i]+"\n"+docs[i][1][n] for i,n in pool_refs],3)["source_only"]
                    cache[resolution,mode]=decision,opened,[pool_refs[k] for k in order]
                decision,opened,refs=cache[resolution,mode]
                # These specific external cases fit the cap; verify the bound, rather than treating a missing read as a miss.
                require(p["status"]=="RETURNED" and p["first"]==opened[0] and p["opened"]==opened and p["decision"]==decision,
                        "source-derived direction, mention span or destination differs")
                need=[(x["doc"],x["sentence"]) for x in p["references"]]
                require(need==refs and p["mapSha256"]==sha(maps[resolution]) and p["mapBytes"]==len(maps[resolution])
                        and p["sourceBytes"]==sum(len(payloads[i]) for i in opened) and
                        p["returnedBytes"]==sum(len(docs[i][1][n].encode()) for i,n in refs),"external ranking or byte count differs")
                references+=len(decision["matches"])
    return {"upstreamCases":len(cases),"checksOfMentionSpans":references,"priorExcludedTitles":880,
            "priorDocumentMisses":misses,"priorMissesWithGoldFirst":first_in,"priorMissingTitlesInFirst":mentioned}


def rdf_check(parts,d):
    from pyshacl import validate
    from rdflib import Graph, Namespace, Literal, URIRef
    g=Graph()
    for raw in parts:g.parse(data=raw,format="json-ld")
    shapes=Graph().parse(HERE/"shapes.ttl",format="turtle");m=Namespace(NS)
    def valid():return validate(g,shacl_graph=shapes)[0]
    require(valid(),"SHACL rejected original")
    rows=list(g.query((HERE/"effects.rq").read_text()))
    expect={(c["treatmentId"],c["controlId"]):(128,c["gained"],c["lost"],c["same"]) for c in d["contrasts"]}
    require(len(rows)==len(expect) and {(str(a),str(b)):(int(n),int(w),int(l),int(s)) for a,b,n,w,l,s in rows}==expect,"RDF contrasts differ")
    pair=URIRef(d["contrasts"][0]["@id"])
    measurement=next(x for x in g.subjects(m.cueMode,Literal("static")) if g.value(x,m.inCondition) is not None)
    mutations=[(pair,m.control,g.value(pair,m.treatment)),(measurement,m.readBytes,Literal(65537)),(m.run,m.policyUpdates,Literal(1))]
    for subject,field,value in mutations:
        old=g.value(subject,field,any=False);require(old is not None and old!=value,"invalid negative case")
        g.set((subject,field,value));require(not valid(),"accepted altered "+str(field));g.set((subject,field,old))
    return {"triples":len(g),"contrasts":len(rows),"mutationsRefused":len(mutations)}


def compare_runs(root,cases,files):
    max_error=0.0;seals={tuple(x["sha256"] for x in root["sealedFiles"])};modes=[root["selectionOrigin"]]
    for file in files:
        other=load(file);stamp=tuple(x["sha256"] for x in other["sealedFiles"])
        require(stamp not in seals and other["protocolSha256"]==root["protocolSha256"] and other["cohortSha256"]==root["cohortSha256"],"duplicate or different run")
        seals.add(stamp);modes.append(other["selectionOrigin"])
        for key in ("conditions","contrasts","bridgeGate","depthGate","wGate"):require(other[key]==root[key],"different reported contrast")
        for c,o in zip(cases,other["cases"],strict=True):
            for key in ("caseId","sourceReads","measurements","required"):
                require(c[key]==o[key],"repeated source, choice, score or cost changed")
            for x,y in zip(c["policies"],o["policies"],strict=True):
                for key in ("selectedMap","revision","policySha256","featureBytes","features"):require(x[key]==y[key],"replayed policy read differs")
                for a,b in zip(x["scores"],y["scores"],strict=True):
                    require(a["candidate"]==b["candidate"] and math.isclose(a["score"],b["score"],abs_tol=1e-10),"repeated policy scores differ")
                    max_error=max(max_error,abs(a["score"]-b["score"]))
    return {"runOrigins":modes,"matchingLookupCells":len(cases)*12,"maximumAbsoluteWScoreDifference":max_error,
            "sealedOutputSets":sorted([sha(encode(list(values))) for values in seals])}


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("root_packet",type=Path);p.add_argument("--parquet",type=Path)
    p.add_argument("--compare",nargs="+",type=Path,help="compare separate complete evaluate.py outputs")
    a=p.parse_args();root,cases,parts,by=packet(a.root_packet);obs=summary(root,cases)
    if a.parquet:
        extra=source_check(a.parquet,cases,obs)
        proof=next(read for _,read in obs.values() if read["decision"] and read["decision"]["witness"])
        witness=proof["decision"]["witness"];lo=witness["startByte"];witness["startByte"]=lo+1
        try:
            source_check(a.parquet,cases,obs)
        except ValueError as err:
            require("mention span or destination" in str(err),"unexpected failure in source-span control")
        else:raise ValueError("accepted a changed mention span")
        finally:witness["startByte"]=lo
        extra["changedSpanRefused"]=True
    else:extra=rdf_check(parts,root)
    if a.compare:extra["replication"]=compare_runs(root,cases,a.compare)
    print(json.dumps({"packet":a.root_packet.stem,"measurements":len(obs),"caseParts":len(parts)-1,**extra},indent=2))
