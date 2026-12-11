"""Qualify the portable RDF graph against its sealed sources and committed competency queries."""
import argparse
import gzip
import json
import math
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Literal, RDF, URIRef
from rdflib.namespace import PROV, SH

from evidence_graph import A, W, HERE, ROOT, blob, build, ident
from oracle import feb29
from verify import require

QUERIES = ROOT/"ontology/queries/hswm_contextual_forgetting"


def query(g, name):
    return list(g.query((QUERIES/f"audit-{name}.rq").read_text()))


def check_comparisons(g, raw):
    expected = {ident("world",k):(v["test"],v["train"]["mean"]) for k,v in raw["worlds"].items()}
    for k, pairs in raw["placebo"].items():
        env, mode=k.split("/")
        if mode=="complement":
            expected[ident("placebo",env,mode)] = pairs,None
    expected[ident("comparison","falseLabels")] = raw["falseLabels"],None
    expected[ident("comparison","rare")] = raw["rare"],None
    rows=query(g,"comparisons")
    require(len(rows)==len(expected) and {r.comparison for r in rows}==set(expected),"comparison coverage")
    for r in rows:
        cases,mean=expected[r.comparison]
        on=off=oracle_sum=0
        for case in cases:
            arms = {t["arm"]:t for t in case["trials"]}
            on += arms["legacy"]["score"]
            off += arms["current"]["score"]
            truth=feb29(case["year"])
            oracle_sum += int(arms["legacy"]["value"]==truth) - int(arms["current"]["value"]==truth)
        require((int(r.pairs),int(r.includedPass),int(r.excludedPass))==(len(cases),on,off) and
                math.isclose(float(r.recordedDelta),(on-off)/len(cases)) and
                math.isclose(float(r.oracleDelta),oracle_sum/len(cases)), "pair roles or scoring channel differ")
        require((r.mean is None) if mean is None else float(r.mean)==mean,"W mismatch")
    stats={g.value(ident("world",k), A.statistics) for k in raw["worlds"]}
    require(stats=={blob(raw["worlds"]["correct"]["train"]["statisticsHash"])}, "different W statistics")
    protected,=g.objects(ident("comparison","rare"),A.protectedPair)
    require(int(g.value(protected,A.year))==3200 and int(g.value(protected,W.pairDelta))==-1, "protected exception lost")


def check_reviews(g, raw):
    reviews=query(g,"reviews")
    by_id={r.review:r for r in reviews}
    expected_traces=set()
    require(len(reviews)==len(by_id)==len(raw["decisions"]), "review coverage")
    for d in raw["decisions"]:
        rev=URIRef(d["id"]); row=by_id[rev]
        env=d["env"]; variant=d["variant"]
        require(row.sameAtFixedSlot.toPython() == (env != "protected"), "backend condition mismatch")
        source=raw["runs"][env]
        different=sum(p["repeat"][0]["bit"]!=p["repeat"][1]["bit"] for p in source)
        require((str(row.decision),str(row.reason),int(row.groups),int(row.complete),int(row.missing),
                 int(row.disagreements),int(row.repeatPairs),int(row.writes),str(row.protocol)) ==
                (d["decision"],d["reason"],d["groups"],d["completePairs"],d["missingPairs"],different,len(source),0,d["protocol"]), "review/control mismatch")
        require((float(row.delta),float(row.lower),float(row.upper))==(d["delta"],d["lower"],d["upper"]), "interval mismatch")
        missing=list(g.objects(rev,W.missingCase))
        require([int(g.value(c,A.year)) for c in missing] == ([source[0]["year"]] if variant=="missing" else []), "wrong missing case")
        for i,pair in enumerate(source):
            if variant=="missing" and i==0: continue
            for j,(t,control) in enumerate(zip(pair["complement"],pair["repeat"],strict=True),1):
                expected_traces.add((rev,pair["year"],"one-stream" if variant=="grouped" else f"year-{pair['year']}",
                    variant=="protected" and i==0,j,A.Included if t["arm"]=="include" else A.Excluded,
                    blob(t["trace"]),t["bit"],blob(control["trace"]),control["bit"]))
    observed=query(g,"traces")
    actual={(r.review,int(r.year),str(r.group),r.protected.toPython(),int(r.slot),r.role,r.trace,
             str(r.prediction),r.repeatTrace,str(r.repeatPrediction)) for r in observed}
    require(len(observed)==len(actual)==222 and actual==expected_traces, "raw trace/ordinal/protocol binding mismatch")


def check_other(g, raw):
    ctx=query(g,"context")
    require(len(ctx)==4 and {(str(r.supplied),int(r.step)) for r in ctx}=={(k,i) for k in raw["labels"] for i in (1,2)}, "context coverage")
    for r in ctx:
        data=raw["labels"][str(r.supplied)]
        u=data["updates"][int(r.step)-1]
        require(str(r.actual)=="modern" and str(r.unknown)==data["unregistered"] and
                float(r.archiveW)==data["archive"]["means"]["legacy"] and float(r.modernW)==data["modern"]["means"]["legacy"] and
                int(r.archiveCorrect)==data["archiveHeldCorrect"] and str(r.archiveChoice)==data["archive"]["arm"] and
                r.feedback==blob(u["feedback"]) and str(r.arm)==u["arm"] and int(r.reward)==u["reward"], "context update mismatch")
    rows=query(g,"recovery")
    require({str(r.schedule) for r in rows}==set(raw["recovery"]) and len(rows)==2, "return coverage")
    for r in rows:
        data=raw["recovery"][str(r.schedule)]
        actions=[a for step in data["training"]["rounds"] for a in step["actions"]]
        first=data["training"]["firstLegacy"]
        require((int(r.calls),int(r.legacyCalls),int(r.endRevision),str(r.status),r.firstReturn.toPython() if r.firstReturn else None,
                 int(r.holdoutCorrect),int(r.holdoutN)) == (len(actions),sum(a["arm"]=="legacy" for a in actions),
                 data["training"]["rev"],"CENSORED" if first is None else "OBSERVED",first,
                 sum(x["score"] for x in data["test"]),len(data["test"])), "return metric mismatch")
    retest=query(g,"retest")
    require(len(retest)==2 and {r.proposal for r in retest}=={ident("proposal","balance-order"),ident("proposal","repeat-gate")}, "retest proposal coverage")
    for r in retest:
        require((str(r.v1),str(r.v2))==("urn:hswm:rule-review:method:v1","urn:hswm:rule-review:method:v2")
                and (str(r.oldDecision),str(r.newDecision),str(r.reason))==("STRENGTHEN_CANDIDATE","HOLD","ORDER_DEPENDENT")
                and (int(r.oldDelta),int(r.newDelta),int(r.groups),int(r.orderDisagreements),int(r.repeatDisagreements))==(1,1,16,16,16),
                "cross-version evidence mismatch")
    prior=query(g,"prior")
    require(len(prior)==3 and {(str(r.status), str(r.integration), int(r.files)) for r in prior if r.files}==
            {("GAPS_REMAIN","PARTIAL",49)} and
            {(str(r.status),str(r.control),int(r.net)) for r in prior if r.control}==
            {("HOLD","frozen-body-cue",3),("HOLD","fixed-lead-body-cue",6)}, "prior assessment scope or contrast differs")


def counterexamples(g, shapes, raw_review):
    def reject(focus, remove, add):
        for t in remove: g.remove(t)
        for t in add: g.add(t)
        try:
            ok,report,_=validate(g,shacl_graph=shapes,focus_nodes=[focus])
            require(not ok and focus in set(report.objects(None,SH.focusNode)), "unrejected mutation: "+str(focus))
        finally:
            for t in add: g.remove(t)
            for t in remove: g.add(t)
    review=URIRef(raw_review["decisions"][0]["id"])
    reject(review,[],[(review,W.authority,Literal("OWNER_ADMITTED"))])
    source=A["receipt-20261211"]
    reject(source,list(g.triples((source,A.fileHash,None))),[])
    exposure=URIRef(str(ident("world","correct"))+"/pair/1700/slot/1")
    role=g.value(exposure,A.role)
    reject(exposure,[(exposure,A.role,role)],[(exposure,A.role,A.Excluded if role==A.Included else A.Included)])
    retest=ident("retest","first-wins")
    reject(retest,list(g.triples((retest,A.laterReview,None))),[(retest,A.laterReview,g.value(retest,A.comparedReview))])

    # A valid number assigned to another year has the right type; the source-level comparison must catch it.
    pair=URIRef(str(ident("reviewer-series","stable","complement"))+"/pair/2000")
    original=(pair,A.year,Literal(2000)); wrong=(pair,A.year,Literal(2001))
    g.remove(original);g.add(wrong)
    try:
        try: check_reviews(g,raw_review)
        except ValueError: pass
        else: raise ValueError("accepted a swapped review case")
    finally:
        g.remove(wrong);g.add(original)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("artifact",nargs="?",type=Path,default=HERE/"audit-evidence.nt.gz")
    args=p.parse_args()
    restored=Graph().parse(data=gzip.decompress(args.artifact.read_bytes()),format="nt")
    source=build()
    require(set(source)==set(restored),"export differs from projection of pinned receipts")
    shapes=Graph().parse(HERE/"audit-shapes.ttl",format="turtle")
    ok,_,report=validate(restored,shacl_graph=shapes)
    require(ok,report)
    primary=json.loads((HERE/"receipt.jsonld").read_bytes())["observations"]
    reviewer=json.loads((HERE/"reviewer-receipt.jsonld").read_bytes())["observations"]
    check_comparisons(restored,primary)
    check_reviews(restored,reviewer)
    check_other(restored,primary)
    counterexamples(restored,shapes,reviewer)
    require(set(restored)==set(source),"mutation fixture escaped its test")
    print(f"{len(restored)} triples; 7 queries; 222 trace bindings; 5 rejected mutations")


if __name__=="__main__":
    main()
