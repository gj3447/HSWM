"""Check graph interchange, source evidence, queries and discriminating mutations."""
import argparse
import copy
import gzip
import json
import math
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Literal, RDF
from rdflib.namespace import PROV, SH

from check_projection import check_projection
from evidence_graph import HERE, S, build, local
from verify_engine import verify
from verify_reversible import verify_reversible


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def query(g, name):
    return list(g.query((HERE/(name+".rq")).read_text()))


def claims(g):
    expected={"lineage":"OBSERVED_ANALOGY","budget":"OBSERVED_ANALOGY","local":"OBSERVED_ANALOGY",
              "partial-view":"OBSERVED_ANALOGY","weakening":"MECHANISM_DIFFERS","order":"MECHANISM_DIFFERS",
              "physical-time":"NOT_TESTED"}
    rows=query(g,"comparison")
    require(len(rows)==len(expected) and {r.comparison:str(r.status) for r in rows} ==
            {S["comparison/"+k]:v for k,v in expected.items()},"comparison status differs")
    for row in rows:
        require(all((node,RDF.type,None) in g for node in (row.leftEvidence,row.rightEvidence)),
                "unbound comparison endpoint")


def queries(g, raw):
    claims(g)
    states={str(r.name):r for r in query(g,"states")}
    event_rows=set()
    token_rows=set()
    for run in raw["runs"]:
        name=run["id"]
        producer={}
        for e in run["events"]:
            parents={producer[t] for t in e["inputs"]}
            for parent in parents or {None}:
                event_rows.add((name,e["id"],e["generation"],e["rule"] if e["id"] else None,parent))
            producer.update(dict.fromkeys(e["outputs"],e["id"]))
        consumed={t for e in run["events"] for t in e["inputs"]}
        consumer={t:e["id"] for e in run["events"] for t in e["inputs"]}
        for i,atoms in enumerate(run["tokens"]):
            for pos,a in enumerate(atoms):
                token_rows.add((name,i,pos,a,producer[i],consumer.get(i),i not in consumed))
        state=[atoms for i,atoms in enumerate(run["tokens"]) if i not in consumed]
        report=states[name]
        require((json.loads(report.initialMultiset),json.loads(report.finalMultiset))==(sorted(run["initial"]),sorted(state))
                and str(report.ordering)==run["ordering"] and int(report.rewrites)==run["replacements"],"wrong state or scheduler")
    actual={(str(r.name),int(r.eventIndex),int(r.generation),int(r.ruleIndex) if r.ruleIndex is not None else None,
             int(r.parentIndex) if r.parentIndex is not None else None) for r in query(g,"events")}
    require(actual==event_rows and len(states)==12,"wrong causal event rows")
    actual_tokens=query(g,"tokens")
    require(len(actual_tokens)==len(token_rows) and {
        (str(r.name),int(r.tokenIndex),int(r.position),int(r.atom),int(r.creatorIndex),
         int(r.consumerIndex) if r.consumerIndex is not None else None,r.active.toPython()) for r in actual_tokens
    }==token_rows,"token identity or ordered incidence differs")
    obs=query(g,"observers")
    expected={(name,mode,b, int(name[-1]) if name.startswith("carry") or b==4 else None)
              for name in ("erase-7","erase-8","carry-7","carry-8")
              for mode in ("current","history") for b in ([0] if mode=="current" else range(5))}
    require(len(obs)==len(expected) and {(str(r.name),str(r.strategy),int(r.budget),int(r.marker) if r.marker is not None else None)
            for r in obs}==expected and all(r.found.toPython()==(r.marker is not None) for r in obs),"marker observer differs")
    rev=query(g,"reversible")
    wanted={(f"reversible-{x}{y}",x,x^y,y,x,True,p) for x in (0,1) for y in (0,1) for p in (0,1)}
    require({(str(r.name),int(r.original),int(r.observedFirst),int(r.observedSecond),int(r.decodedFromBoth),
              r.restoredAfterTwo.toPython(),int(r.possibleWithFirstOnly)) for r in rev}==wanted and len(rev)==8,
            "reversible observer lost current-state ambiguity")
    hswm=query(g,"hswm")
    require(len(hswm)==16,"HSWM probe coverage")
    for r in hswm:
        which=str(r.branch).split(":")[-1]; revno=int(r.revision)
        require((which=="learned" and revno in (6,7,8)) or (which=="frozen" and revno==6),"wrong branch/revision")
        legacy=str(r.rule)=="rule:legacy"; modern=str(r.context)=="modern"
        expected_mean=(2/(revno-3) if modern else 2/3) if legacy else .5
        require(math.isclose(float(r.mean),expected_mean) and r.selected.toPython() == (legacy != (modern and revno==8)),
                "native HSWM W or decision differs")
    for rule in ("rule:legacy","rule:current"):
        require(len({r.sourceHash for r in hswm if str(r.rule)==rule})==1,"rule source changed")
    for b in range(3):
        node=S[f"hswm-observer/{b}"]
        require(g.value(node,S.found).toPython()==(b==2) and len(set(g.objects(node,S.readPolicy)))==b+1,"wrong HSWM budget")
        value=g.value(node,S.recalledMean)
        require(math.isclose(float(value),2/3) if b==2 else value is None,"spurious W recall")
    lock=json.loads((HERE/"sources.json").read_bytes())["files"]
    source_rows=query(g,"components")
    require({str(r.path):str(r.blob) for r in source_rows}=={k:v["gitBlob"] for k,v in lock.items()} and
            {(str(r.path),str(r.includedFile)) for r in source_rows if r.includedFile}==
            {(p,dep) for p,v in lock.items() for dep in v["includes"]},"source dependency mismatch")
    return len(event_rows),len(hswm)


def counterexamples(g, shapes, raw):
    def reject(focus, remove, add):
        for triple in remove: g.remove(triple)
        for triple in add: g.add(triple)
        try:
            valid,report,_=validate(g,shacl_graph=shapes,focus_nodes=[focus])
            require(not valid and focus in set(report.objects(None,SH.focusNode)),"SHACL accepted corruption")
        finally:
            for triple in add: g.remove(triple)
            for triple in remove: g.add(triple)
    event=local("join-forward","event",2)
    reject(event,[],[(event,PROV.wasInformedBy,local("join-forward","event",1))])
    token=local("erase-7","token",0)
    reject(token,[(token,S.activeAtEnd,Literal(False))],[(token,S.activeAtEnd,Literal(True))])
    slot=local("erase-7","token",0,"arg",1)
    reject(token,[(slot,S.denotes,local("erase-7","atom",7))],[(slot,S.denotes,local("carry-7","atom",7))])
    reader=local("erase-7","observer","history",1)
    reject(reader,[],[(reader,S.marker,Literal(7))])
    theory=S["comparison/physical-time"]
    old=(theory,S.status,Literal("NOT_TESTED")); bad=(theory,S.status,Literal("OBSERVED_ANALOGY"))
    g.remove(old);g.add(bad)
    try:
        try: claims(g)
        except ValueError: pass
        else: raise ValueError("accepted unsupported equivalence")
    finally:
        g.remove(bad);g.add(old)
    changed=copy.deepcopy(raw)
    join=next(r for r in changed["runs"] if r["id"]=="join-reverse")
    join["events"][-1]["inputs"].reverse()
    try: verify(changed)
    except ValueError: pass
    else: raise ValueError("accepted reversed input roles")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph",type=Path,default=HERE/"comparison.nt.gz")
    parser.add_argument("--native",type=Path,default=HERE/"native.json")
    parser.add_argument("--reversible",type=Path,default=HERE/"reversible.json")
    parser.add_argument("--upstream",type=Path)
    args=parser.parse_args()
    raw=args.native.read_bytes(); rev=args.reversible.read_bytes()
    g=Graph().parse(data=gzip.decompress(args.graph.read_bytes()),format="nt")
    rebuilt=build(raw,rev,args.upstream)
    require(set(g)==set(rebuilt),"packaged graph differs from its input receipts")
    base=json.loads(raw);extra=json.loads(rev)
    verify_reversible(extra)
    results=check_projection(g,{"upstream":base["upstream"],"runs":base["runs"]+extra["runs"]})
    shapes=Graph().parse(HERE/"shapes.ttl",format="turtle")
    ok,_,report=validate(g,shacl_graph=shapes)
    require(ok,report)
    events,ws=queries(g,{"runs":base["runs"]+extra["runs"]})
    counterexamples(g,shapes,base)
    require(set(g)==set(rebuilt),"test mutation remained in projection")
    print(f"{len(g)} triples, {len(results['runs'])} runs, {results['tokens']} tokens, {events} event-query rows, "
          f"{ws} HSWM weights; 8 queries and 6 negative controls passed")


if __name__=="__main__":
    main()
