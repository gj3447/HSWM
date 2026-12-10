"""Score a sealed first-source intervention. Grade publication never writes a policy or reopens a lookup."""
import argparse
from collections import Counter
import json
from pathlib import Path
from run import OLD_PACKET, OLD_PIN, source_pins
from study import HERE, ROOT, NS, PROGRAM, encode, load, put, require, sha
from grade import sign_p


def pinned(path,pin):
    raw=path.read_bytes();require(sha(raw)==pin,"digest mismatch: "+path.name)
    return json.loads(raw)


def metric(r,gold):
    refs={(x["doc"],x["sentence"]) for x in r["references"]};needed=set(map(tuple,gold))
    require(len(refs)==len(r["references"])<=PROGRAM["sentenceBudget"] and len(r["opened"])==len(set(r["opened"]))<=2,"lookup budget")
    require({i for i,n in refs}<=set(r["opened"]) and [x["rank"] for x in r["references"]]==list(range(1,len(refs)+1)),"unread sentence")
    docset={i for i,n in needed}
    complete=bool(needed) and needed<=refs
    docs=bool(needed) and docset<=set(r["opened"])
    first_hit=bool(r["opened"]) and r["opened"][0] in docset
    f1=2*len(needed & refs)/(len(needed)+len(refs)) if needed or refs else 0.0
    reason=("complete" if complete else "budget" if r["status"]!="RETURNED" else "empty-gold" if not needed
            else "output-capacity" if len(needed)>PROGRAM["sentenceBudget"] else "first-missed" if not docs and not first_hit
            else "second-missed" if not docs else "sentence-ranking")
    return dict(complete=complete,exact=bool(needed) and needed==refs,docComplete=docs,firstRelevant=first_hit,f1=f1,diagnosis=reason)


def assess(data,out):
    lock=load(HERE/"cohort.json");sealed=load(out/"sealed.json")
    require(load(data/"cohort.json")==lock and source_pins()==sealed["implementation"],"different cohort/implementation")
    require(sealed["protocolSha256"]==lock["protocolSha256"]==sha((HERE/"protocol.jsonld").read_bytes()) and
            sealed["cohortSha256"]==sha((HERE/"cohort.json").read_bytes()),"wrong registered study")
    parts={f:pinned(out/f,pin) for f,pin in sealed["files"].items()}
    require(set(parts)=={"frozen.json","learned.json","lookups.json"},"missing blind seal")
    prior=pinned(OLD_PACKET,OLD_PIN)
    reports={p:parts[p+".json"] for p in ("frozen","learned")}
    native=sealed["scope"]=="NATIVE_REOPEN"
    if native:
        require(len({r["pid"] for r in reports.values()})==2 and len({r["parent"] for r in reports.values()})==1,"worker identity")
        for p,r in reports.items():require(r["head"]==prior["nativeStarts"][p]["head"],"native baseline head changed")
    routes={p:{(r["caseId"],r["cueMode"]):r for r in report["rows"]} for p,report in reports.items()}
    need_rows=PROGRAM["auditCases"]*len(PROGRAM["cueModes"])
    require(all(len(report["rows"])==len(routes[p])==need_rows for p,report in reports.items()),"duplicate/missing W reads")
    raw=parts["lookups.json"]
    measurements={(r["caseId"],r["policy"],r["cueMode"]):r for r in raw}
    require(len(raw)==len(measurements)==need_rows*len(PROGRAM["firstPolicies"]),"incomplete measurement matrix")
    labels=pinned(data/"grades/audit.json",lock["gradeSha256"])
    cases=[]; outcomes={};pairlist=[]
    for c in lock["cases"]:
        cid=c["caseId"];gold=labels[cid]
        probes={};by_signature={};reads=[];w_reads=[]
        for p in PROGRAM["firstPolicies"]:
            baseline=None
            condition_rows={}
            decision_id=None
            if p in reports:
                chosen=[routes[p][cid,m] for m in PROGRAM["cueModes"]]
                reference={k:v for k,v in chosen[0].items() if k!="cueMode"}
                require(all({k:v for k,v in x.items() if k!="cueMode"}==reference for x in chosen),"W was not held fixed")
                state=prior["nativeStarts"][p]
                require(reference["policySha256"]==state["policySha256"] and reference["revision"]==state["revision"],"W read mismatch")
                decision_id=NS+cid+"-"+p+"-decision"
                w_reads.append({"@id":decision_id,"@type":"PolicyRead","policy":p,"selectedMap":reference["selected"],
                    "revision":state["revision"],"policySha256":state["policySha256"],"prov:used":{"@id":"urn:sha256:"+state["policySha256"]},
                    "featureBytes":reference["featureBytes"],"features":reference["values"],"scores":reference["scores"],
                    **({k:reference[k] for k in ("planSha256","eventSha256","decisionSha256")} if native else {})})
            for mode in PROGRAM["cueModes"]:
                r=measurements[cid,p,mode];action=r["decision"]
                expected=routes[p][cid,mode] if p in reports else None
                require(r["map"]==(expected["selected"] if expected else "lead") and
                        r["featureBytes"]==(expected["featureBytes"] if expected else 0) and r["mapSha256"]==c["maps"][r["map"]],"wrong first decision")
                require(r["readBytes"]==r["featureBytes"]+r["mapBytes"]+r["sourceBytes"]<=PROGRAM["maximumReadBytes"],"cost mismatch")
                # One source read proves the second selection; W execution metadata stays on each arm.
                proof={k:r[k] for k in ("map","mapSha256","first","decision","opened","references","mapBytes","sourceBytes","returnedBytes","status")}
                probe_id=NS+cid+"-probe-"+sha(encode(proof))[:24]
                require(probe_id not in by_signature or by_signature[probe_id]==proof,"colliding probe")
                by_signature[probe_id]=proof
                if probe_id not in probes:
                    probes[probe_id]={"@id":probe_id,"@type":"SourceRead",**proof}
                result=metric(r,gold)
                name=p+"-"+mode
                sample={"@id":NS+cid+"-"+name,"@type":"Measurement","inCondition":{"@id":NS+name},
                    "sourceRead":{"@id":probe_id},"policy":p,"cueMode":mode,"readBytes":r["readBytes"],
                    "changedSecond":bool(action and action["baselineSecond"]!=action["second"]),**result}
                if decision_id:sample["policyRead"]={"@id":decision_id}
                reads.append(sample);condition_rows[mode]=r
                outcomes[cid,name]=(r,sample)
                if mode=="static":baseline=r
                elif action and baseline["decision"]:
                    require(r["first"]==baseline["first"] and action["baselineSecond"]==baseline["decision"]["second"],"first stage changed")
            linked,rotated=condition_rows["body-cue"]["decision"],condition_rows["rotated-cue"]["decision"]
            if linked and rotated:
                strip=lambda a:[{k:v for k,v in m.items() if k!="target"} for m in a["matches"]]
                require(strip(linked)==strip(rotated),"negative control changed cue text")
        cases.append({"@id":NS+cid,"@type":"AuditCase","caseId":cid,"questionSha256":c["questionSha256"],
                      "sourceSha256":{"@list":c["sourceSha256"]},"required":[{"doc":i,"sentence":n} for i,n in sorted(set(map(tuple,gold)))],
                      "policies":w_reads,"sourceReads":list(probes.values()),"measurements":reads})
    ids=[c["caseId"] for c in cases];totals=[]
    for p in PROGRAM["firstPolicies"]:
        for m in PROGRAM["cueModes"]:
            key=p+"-"+m; group=[outcomes[i,key] for i in ids]
            counts={k:sum(s[k] for r,s in group) for k in ("complete","docComplete","firstRelevant","exact","changedSecond","readBytes")}
            totals.append({"@id":NS+key,"@type":"Condition","condition":key,"policy":p,"cueMode":m,"cases":len(group),
                           **counts,"macroF1":sum(s["f1"] for r,s in group)/len(group),
                           "diagnoses":dict(Counter(s["diagnosis"] for r,s in group)),"maps":dict(Counter(r["map"] for r,s in group)),
                           "reasons":dict(Counter(r["decision"]["reason"] if r["decision"] else "BUDGET" for r,s in group))})
        pairlist += [(p+"-"+a,p+"-"+b) for a,b in [("body-cue","static"),("body-cue","lead-cue"),("body-cue","rotated-cue"),("lead-cue","static")]]
    pairlist += [("learned-body-cue",p+"-body-cue") for p in ("frozen","fixed-lead")]
    contrasts=[]
    for a,b in pairlist:
        wins=[i for i in ids if outcomes[i,a][1]["complete"] and not outcomes[i,b][1]["complete"]]
        losses=[i for i in ids if outcomes[i,b][1]["complete"] and not outcomes[i,a][1]["complete"]]
        contrasts.append({"@id":NS+a+"-vs-"+b,"@type":"PairedContrast","treatment":{"@id":NS+a},"control":{"@id":NS+b},
                          "treatmentId":a,"controlId":b,"gains":wins,"losses":losses,"gained":len(wins),"lost":len(losses),
                          "same":len(ids)-len(wins)-len(losses),"net":len(wins)-len(losses),"signP":sign_p(len(wins),len(losses))})
    net={(c["treatmentId"],c["controlId"]):c["net"] for c in contrasts}
    def gate(eligible):return "RETAIN_FOR_REPLICATION" if eligible else "HOLD"
    return {"@context":{"@vocab":NS,"prov":"http://www.w3.org/ns/prov#","opened":{"@container":"@list"},"features":{"@container":"@list"}},
        "@id":NS+"run","@type":"prov:Activity","prov:used":[{"@id":"urn:sha256:"+p} for p in (OLD_PIN,lock["protocolSha256"],lock["upstreamSha256"])],
        "protocolSha256":lock["protocolSha256"],"cohortSha256":sealed["cohortSha256"],"analysisSha256":sha(Path(__file__).read_bytes()),"scope":PROGRAM["scope"],"selectionOrigin":sealed["scope"],
        "criteriaOwner":PROGRAM["criteriaOwner"],"observationRole":PROGRAM["observationRole"],"modelCalls":0,"policyUpdates":0,
        "executionPins":[{"path":k,"sha256":v} for k,v in sealed["implementation"].items()],
        "sealedFiles":[{"file":k,"sha256":v} for k,v in sealed["files"].items()],"priorPolicies":prior["nativeStarts"],
        "readback":[{"policy":p,"reads":len(r["rows"]),"revision":prior["nativeStarts"][p]["revision"],
                     **({"observedHead":r["head"],"stateRevision":r["stateRevision"],"witness":"DISTINCT_CHILD_MATCHED_PARENT_AND_NATIVE_HEAD"}
                         if native else {"witness":"NUMERICAL_RECONSTRUCTION_FROM_PUBLISHED_UPDATES"})} for p,r in reports.items()],
        "cases":cases,"conditions":totals,"contrasts":contrasts,
        "bridgeGate":gate(all(net["fixed-lead-body-cue","fixed-lead-"+b]>=PROGRAM["bridgeMinimumNet"] for b in ("static","rotated-cue"))),
        "depthGate":gate(net["fixed-lead-body-cue","fixed-lead-lead-cue"]>=PROGRAM["depthMinimumNet"]),
        "wGate":gate(all(net["learned-body-cue",p+"-body-cue"]>=PROGRAM["transferMinimumNet"] for p in ("frozen","fixed-lead")))}


def pack(d,folder):
    folder.mkdir(mode=0o700,parents=True,exist_ok=False)
    head={k:v for k,v in d.items() if k!="cases"};head["cases"]=[];head["casePackets"]=[]
    for offset in range(0,len(d["cases"]),32):
        cases=d["cases"][offset:offset+32]
        block=encode({"@context":d["@context"],"@graph":cases})
        pin=sha(block);put(folder/(pin+".jsonld"),block)
        head["casePackets"].append({"@id":NS+"part-"+str(1+offset//32),"@type":"CasePacket","sha256":pin,
                                    "firstOrdinal":offset+1,"count":len(cases)})
        head["cases"].extend({"@id":c["@id"]} for c in cases)
    blob=encode(head);pin=sha(blob);put(folder/(pin+".jsonld"),blob)
    return pin


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("data",type=Path);p.add_argument("sealed",type=Path)
    p.add_argument("--pack",type=Path,help="write a root and bounded case graphs to a new folder")
    a=p.parse_args();result=assess(a.data,a.sealed)
    print(pack(result,a.pack) if a.pack else json.dumps(result,ensure_ascii=False,separators=(",",":"),allow_nan=False))
