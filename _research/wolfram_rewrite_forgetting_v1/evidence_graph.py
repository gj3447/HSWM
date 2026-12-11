"""Project native SetReplace events and source-pinned HSWM evidence into RDF."""
import argparse
import gzip
import hashlib
import json
import subprocess
from collections import deque
from pathlib import Path

from rdflib import Graph, Literal, Namespace, RDF, RDFS, URIRef
from rdflib.namespace import DCTERMS, PROV

from hswm_evidence import add_hswm
from run import CORE, HEADERS, PIN
from verify_engine import verify
from verify_reversible import verify_reversible

HERE = Path(__file__).resolve().parent
S = Namespace("urn:hswm:setreplace-study:")
ENGINE = URIRef(f"https://github.com/maxitg/SetReplace/tree/{PIN}")
REPO = "https://github.com/gj3447/HSWM"
TOOLS = URIRef("https://www.wolframphysics.org/tools/")
TIME = URIRef("https://wolframphysics.org/technical-introduction/potential-relation-to-physics/time-and-spacetime/index.html")
EVENTS = URIRef("https://www.wolframphysics.org/technical-introduction/the-updating-process-in-our-models/updating-events-and-causal-dependence/")
OBSERVER = URIRef("https://writings.stephenwolfram.com/2024/10/on-the-nature-of-time/")
PREREG = "c20722fda68f558ada44e98494ec01b9d32f20ee"
STRUCTURAL = "1d519c4850561f1e03ae887e31420117fd37c9f2"
REVERSIBLE = "04dd90df0723cb5c019c00dd87c40fc98665cdc4"
NATIVE_SHA = "bd73d58ae9790a72644f200942bcdf3879aef5333ed0deadf24fa2361fcea082"
REVERSIBLE_SHA = "f8462853a8ba627c5755422626a4750fcfcad30e6aae4c2c34accafe3612035b"
RUN_REV = "d6c2d80e5240a25df0061a8415ac07f095a9e38b"
CATALOG = "sym:Concept:hswm-world-model-2026-10-26-"


def put(g, subject, predicate, value):
    g.add((subject, predicate, value if isinstance(value, (URIRef, Literal)) else Literal(value)))


def node(g, subject, kind, **fields):
    g.add((subject, RDF.type, kind))
    for key, value in fields.items():
        put(g, subject, S[key], value)
    return subject


def local(name, *parts):
    return S["/".join(map(str, ("run", name, *parts)))]


def source(path):
    return URIRef(f"https://github.com/maxitg/SetReplace/blob/{PIN}/{path}")


def source_graph(g, checkout):
    lock = json.loads((HERE/"sources.json").read_text())
    files = lock["files"]
    known = {"LICENSE", *("libSetReplace/"+name for name in (*CORE,*HEADERS))}
    if lock["revision"] != PIN or set(files) != known or lock["license"] != "MIT":
        raise ValueError("unexpected source manifest")
    node(g,ENGINE,S.EngineRevision,revision=PIN,project="maxitg/SetReplace")
    put(g,ENGINE,DCTERMS.license,source("LICENSE"))
    put(g,ENGINE,RDFS.seeAlso,TOOLS)
    for path, entry in files.items():
        if checkout is not None:
            data = subprocess.check_output(["git","-C",checkout,"show",f"{PIN}:{path}"])
            header = f"blob {len(data)}\0".encode()
            includes = ["libSetReplace/"+line.split('"')[1] for line in data.decode().splitlines()
                        if line.startswith('#include "')]
            if hashlib.sha1(header+data).hexdigest() != entry["gitBlob"] or includes != entry["includes"]:
                raise ValueError("upstream bytes or includes differ: "+path)
        file = node(g,source(path),S.SourceFile,path=path,gitBlob=entry["gitBlob"])
        put(g,file,DCTERMS.isPartOf,ENGINE)
        for dep in entry["includes"]:
            if dep not in known: raise ValueError("unknown local dependency: " + dep)
            put(g,file,S.includesFile,source(dep))
    roles = {"Rule.hpp":"입출력 토큰 패턴", "HypergraphMatcher.cpp":"일치하는 토큰과 적용 순서",
             "AtomsIndex.cpp":"원자에서 토큰으로 가는 역색인", "HypergraphSubstitutionSystem.cpp":"치환 실행과 토큰 이력",
             "TokenEventGraph.cpp":"토큰 생성·소비 사건과 세대", "IDTypes.hpp":"토큰 식별자·원자·패턴 변수"}
    for file, label in roles.items():
        put(g,source("libSetReplace/"+file),RDFS.label,Literal(label,lang="ko"))


def arguments(g, owner, sequence, run_name, rule=None):
    for pos, atom in enumerate(sequence):
        slot = node(g,URIRef(f"{owner}/arg/{pos}"),S.Argument,position=pos,atom=atom)
        put(g,owner,S.argument,slot)
        if rule is None:
            vertex = node(g,local(run_name,"atom",atom),S.Atom,atomIndex=atom,run=local(run_name))
            put(g,slot,S.denotes,vertex)
        else:
            term = node(g,URIRef(f"{rule}/term/{atom}"),S.Variable if atom<0 else S.Constant,code=atom)
            put(g,slot,S.patternTerm,term)


def marker_read(start, tokens, parents, budget):
    """Only inspect the frontier's incidences and follow at most budget backward event hops."""
    queue = deque([(start,0)])
    visited = set()
    while queue:
        token, depth = queue.popleft()
        if token in visited:
            continue
        visited.add(token)
        for atom in tokens[token]:
            if atom in (7,8):
                return atom,visited
        if depth < budget:
            queue.extend((p,depth+1) for p in parents[token])
    return None,visited


def project_run(g, case, receipt):
    name = case["id"]
    run = node(g,local(name),S.Run,caseName=name,ordering=case["ordering"],maxEvents=case["maximumEvents"],
               replacements=case["replacements"],randomSeed=0,maxDestroyers=1)
    put(g,run,PROV.used,ENGINE)
    put(g,run,S.recordedIn,receipt)
    commit = REVERSIBLE if name.startswith("reversible-") else STRUCTURAL if name.startswith("shape-") else PREREG
    put(g,run,S.preregisteredAt,URIRef(f"{REPO}/commit/{commit}"))

    for index,rule in enumerate(case["rules"]):
        rid = node(g,local(name,"rule",index),S.Rule,ruleIndex=index,run=run)
        put(g,run,S.usesRule,rid)
        for side,key in (("lhs","inputs"),("rhs","outputs")):
            for pos,pattern in enumerate(rule[key]):
                term = node(g,URIRef(f"{rid}/{side}/{pos}"),S.TokenPattern,position=pos)
                put(g,rid,S[side],term)
                arguments(g,term,pattern,name,rid)

    creators,consumed,parents = {},{},{}
    for event in case["events"]:
        i=event["id"]
        eid=node(g,local(name,"event",i),S.Event,run=run,eventIndex=i,generation=event["generation"])
        if i:
            put(g,eid,S.appliedRule,local(name,"rule",event["rule"]))
        for key in ("inputs","outputs"):
            for pos,token in enumerate(event[key]):
                tid=local(name,"token",token)
                slot=node(g,URIRef(f"{eid}/{key}/{pos}"),S.EventSlot,position=pos,token=tid)
                put(g,eid,S.inputSlot if key=="inputs" else S.outputSlot,slot)
                if key=="inputs":
                    consumed[token]=i
                    put(g,eid,PROV.used,tid)
                    put(g,eid,PROV.wasInformedBy,local(name,"event",creators[token]))
                else:
                    creators[token]=i
                    parents[token]=event["inputs"]

    final=[]
    for i,atoms in enumerate(case["tokens"]):
        tid=node(g,local(name,"token",i),S.Token,run=run,tokenIndex=i,activeAtEnd=i not in consumed)
        arguments(g,tid,atoms,name)
        put(g,tid,PROV.wasGeneratedBy,local(name,"event",creators[i]))
        if i in consumed:
            put(g,tid,PROV.wasInvalidatedBy,local(name,"event",consumed[i]))
        else:
            final.append(i)
    # Derive state identity from the multiset of ordered payloads; local token IDs are history-specific.
    def state_signature(ids):
        return json.dumps(sorted(case["tokens"][i] for i in ids),separators=(",",":"))
    put(g,run,S.initialMultiset,state_signature(case["events"][0]["outputs"]))
    put(g,run,S.finalMultiset,state_signature(final))
    if name.startswith(("erase-","carry-")):
        start,=(i for i in final if case["tokens"][i][0]==104)
        for strategy,budgets in (("current", [0]),("history",range(5))):
            for budget in budgets:
                if strategy=="current":
                    atoms={atom for i in final for atom in case["tokens"][i]}
                    markers=atoms.intersection((7,8))
                    marker=next(iter(markers)) if len(markers)==1 else None
                    visited=set(final)
                else:
                    marker,visited=marker_read(start,case["tokens"],parents,budget)
                obs=node(g,local(name,"observer",strategy,budget),S.ObserverResult,
                         run=run,strategy=strategy,budget=budget,found=marker is not None)
                if marker is not None: put(g,obs,S.marker,marker)
                for token in visited: put(g,obs,S.readToken,local(name,"token",token))


def reversible_readout(g, cases):
    groups = {}
    for case in cases:
        name = case["id"]
        initial, middle, end = (case["tokens"][e["outputs"][0]] for e in case["events"])
        # Give the decoders only the indicated coordinates of the current token.
        first, second = middle[0]-10, middle[1]-20
        original = initial[0]-10
        reading = node(g,local(name,"view-at-one"),S.PartialView,run=local(name),atStep=1,
                       originalBit=original,firstBit=first,secondBit=second,
                       decodedFromBoth=first^second,restoredAfterTwo=(initial==end))
        put(g,reading,S.readToken,local(name,"token",case["events"][1]["outputs"][0]))
        groups.setdefault(first,[]).append((reading, original))
    for first, readings in groups.items():
        observed=node(g,S[f"first-bit-view/{first}"],S.ObservationClass,firstBit=first)
        for reading, bit in readings:
            put(g,observed,S.containsReading,reading)
            put(g,observed,S.possibleOriginalBit,bit)


def comparisons(g, hswm):
    # Mapping hypotheses are attributed research interpretations with two separate evidence endpoints.
    rows=[
        ("lineage","현재 사용에서 벗어난 관계의 계보","OBSERVED_ANALOGY",local("erase-7","event",1),hswm["history"],
         "소비된 토큰의 과거 발생과 대체된 정책 판본을 각각 사건·판본 이력으로 다시 식별한다.",
         "토큰 발생과 정책 판본의 보존 단위가 다르다.",EVENTS,"w1"),
        ("budget","탐색 예산에 따른 과거 접근","OBSERVED_ANALOGY",local("erase-7","observer","history",4),hswm["observer"],
         "각 이력에서 역방향 링크만 허용하면 목표에 도달하기 위한 최소 홉이 있다.",
         "기록된 토큰 또는 판본과 탐색 알고리즘을 사용한 결과다. 계산적 비환원성의 측정은 별도다.",OBSERVER,"w5"),
        ("partial-view","관측 범위와 정보 보존","OBSERVED_ANALOGY",S["first-bit-view/0"],hswm["weight"],
         "가역계에서 첫 자리만으로는 과거 비트를 구분하지 못한다. HSWM에서도 현재 선택 하나만으로는 보존된 옛 선택 성향을 판별하지 못한다.",
         "비트계는 완전히 판독 가능한 작은 전단사다. HSWM의 비교는 보존한 부모 통계를 사용한 개입이며 학습 전체의 가역성을 뜻하지 않는다.",OBSERVER,"c6"),
        ("local","국소 변화와 주변 상태 보존","OBSERVED_ANALOGY",local("erase-7","token",1),hswm["local"],
         "선택하지 않은 토큰과 독립 구문맥의 선택 값이 각각 그대로 남는다.",
         "HSWM의 독립 좌표 조건이 공유 특징이나 임의 규칙계에도 성립하는지는 미검증이다.",EVENTS,"c4"),
        ("weakening","토큰 소비와 문맥별 규칙 약화","MECHANISM_DIFFERS",local("shape-edge","event",1),hswm["weight"],
         "SetReplace는 입력 발생을 소비해 새 발생을 만든다. HSWM에서는 같은 규칙 원문을 두고 후보 통계 교환만으로 선택이 뒤집혔다.",
         "이 SetReplace 실행의 치환 규칙은 고정됐다. 보상이나 학습된 W를 두지 않았다.",EVENTS,"w1"),
        ("order","실행 순번·의존 간선·규칙 기여의 구별","MECHANISM_DIFFERS",local("join-reverse","event",3),hswm["order"],
         "생산된 토큰을 소비해야 사건 의존 간선이 생긴다. HSWM 판정기의 효과는 실행 순서·반복 대조를 별도로 읽는다.",
         "두 순서의 DAG 일치는 우주 전체의 causal invariance나 과제 효용을 보장하지 않는다.",EVENTS,"w3"),
        ("physical-time","물리 시간과 망각의 동일성","NOT_TESTED",local("carry-8"),hswm["scope"],
         "갱신 횟수가 같아도 규칙에 따라 표식 보존 여부가 달라진다.",
         "이 유한 실행들은 실제 우주의 동역학이나 HSWM의 장기 인지를 검증하지 않는다.",TIME,"w4")]
    for key,label,status,left,right,criterion,limit,origin,catalog_key in rows:
        comparison=node(g,S["comparison/"+key],S.Comparison,status=status,leftEvidence=left,rightEvidence=right,
                        criterion=Literal(criterion,lang="ko"),limitation=Literal(limit,lang="ko"))
        put(g,comparison,RDFS.label,Literal(label,lang="ko"))
        put(g,comparison,PROV.wasAttributedTo,S.researcher)
        put(g,comparison,PROV.wasInfluencedBy,origin)
        concept=URIRef(CATALOG+catalog_key)
        put(g,comparison,DCTERMS.relation,concept)
        put(g,concept,DCTERMS.source,URIRef(f"{REPO}/blob/3b3b24c045591b69504714853ed459622a5bd9e0/ontology/identity/hswm_core/HSWM_WORLD_MODEL_CONTINUITY_ONTOLOGY.v1.json"))


def build(raw_bytes, reversible_bytes, checkout=None):
    raw=json.loads(raw_bytes)
    verify(raw)
    rev_raw=json.loads(reversible_bytes)
    verify_reversible(rev_raw)
    sha=hashlib.sha256(raw_bytes).hexdigest()
    if sha!=NATIVE_SHA: raise ValueError("native output differs from the sealed run")
    g=Graph()
    for prefix,ns in (("s",S),("prov",PROV),("dct",DCTERMS)):
        g.bind(prefix,ns)
    source_graph(g,checkout)
    put(g,S.researcher,RDF.type,PROV.SoftwareAgent)
    receipt=node(g,URIRef("urn:sha256:"+sha),S.NativeReceipt,sha256=sha)
    artifacts=f"{REPO}/blob/{RUN_REV}/_research/wolfram_rewrite_forgetting_v1/"
    put(g,receipt,DCTERMS.source,URIRef(artifacts+"native.json"))
    put(g,receipt,PROV.wasDerivedFrom,ENGINE)
    for case in raw["runs"]: project_run(g,case,receipt)
    rev_hash=hashlib.sha256(reversible_bytes).hexdigest()
    if rev_hash!=REVERSIBLE_SHA: raise ValueError("reversible output differs from the sealed run")
    rev_receipt=node(g,URIRef("urn:sha256:"+rev_hash),S.NativeReceipt,sha256=rev_hash)
    put(g,rev_receipt,DCTERMS.source,URIRef(artifacts+"reversible.json"))
    put(g,rev_receipt,PROV.wasDerivedFrom,ENGINE)
    for record in (receipt,rev_receipt):
        put(g,record,S.adapter,URIRef(artifacts+"run.cpp"))
        put(g,record,S.compiler,"g++ (Debian 14.2.0-19) 14.2.0")
    for case in rev_raw["runs"]: project_run(g,case,rev_receipt)
    reversible_readout(g,rev_raw["runs"])
    comparisons(g,add_hswm(g))
    return g


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path,help="새 N-Triples gzip 파일")
    parser.add_argument("--native",type=Path,default=HERE/"native.json")
    parser.add_argument("--reversible",type=Path,default=HERE/"reversible.json")
    parser.add_argument("--upstream",type=Path,help="고정 Git 파일 해시와 include 관계도 검산")
    args=parser.parse_args()
    graph=build(args.native.read_bytes(),args.reversible.read_bytes(),args.upstream)
    triples="".join(sorted(graph.serialize(format="nt").splitlines(keepends=True))).encode()
    data=gzip.compress(triples,compresslevel=9,mtime=0)
    with args.output.open("xb") as out: out.write(data)
    print(f"{len(graph)} triples; sha256={hashlib.sha256(data).hexdigest()}")


if __name__=="__main__":
    main()
