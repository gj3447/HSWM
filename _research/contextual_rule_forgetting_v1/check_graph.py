"""완전한 실험용 JSON-LD 그래프를 SHACL과 질의로 독립 검증한다."""
import hashlib
import argparse
import json
import math
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Namespace, RDF, Literal, URIRef
from rdflib.compare import isomorphic

here = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("input", type=Path, help="study.mjs 출력 디렉터리 또는 보존한 Turtle 그래프")
parser.add_argument("--snapshot", type=Path, help="검증한 합집합을 새 Turtle 파일에 보존")
args = parser.parse_args()
graph = Graph()
if args.input.is_dir():
    for branch in ("learned", "frozen"):
        graph.parse(args.input / f"{branch}-history.jsonld", format="json-ld")
else:
    graph.parse(args.input, format="turtle")
w = Namespace("urn:hswm:activation-history:")
shapes = Graph().parse(here / "shapes.ttl", format="turtle")
assert validate(graph, shacl_graph=shapes)[0]
weight_rows = list(graph.query((here / "weights.rq").read_text()))
use_rows = list(graph.query((here / "history.rq").read_text()))
for branch, last in (("learned", 8), ("frozen", 6)):
    branch_id = URIRef("urn:hswm:rule-forgetting-study:" + branch)
    weights = [r for r in weight_rows if r.branch == branch_id]
    assert len(weights) == (last+1)*4
    for rule, field in (("rule:legacy","legacy"), ("rule:current","current")):
        rule_node, = graph.subjects(w.uid, Literal(rule))
        body = str(graph.value(rule_node, w.text))
        assert json.loads(body)["semanticText"] == f"Read the {field} field. Return MISSING if it is absent."
        assert str(graph.value(rule_node,w.content)) == "urn:sha256:" + hashlib.sha256(body.encode()).hexdigest()
        assert len(list(graph.objects(rule_node,w.role))) == 4
    for r in weights:
        rev = int(r.revision)
        if rev < 6:
            continue
        legacy = str(r.rule) == "rule:legacy"
        modern = str(r.context) == "modern"
        expected = (2/(3+rev-6) if modern else 2/3) if legacy else 1/2
        assert math.isclose(float(r.mean), expected, rel_tol=1e-10)
        assert r.selected.toPython() == (legacy != (modern and rev == 8))
    uses = [r for r in use_rows if r.branch == branch_id]
    assert len(uses) == 11
    assert sum(str(row.status)=="UPDATED" for row in uses)==last
    assert sum(row.reward is None for row in uses)==1
    assert all(int(row.toRevision) == int(row.fromRevision)+1 for row in uses if row.toRevision is not None)
    assert all(str(row.observed)=="kept" for row in uses if row.reward is not None)
    print(f"{branch}: revisions={last+1}, contextual weights={len(weights)}, uses={len(uses)}")
intervention, = graph.subjects(RDF.type, w.InterventionTest)
assert [str(graph.value(intervention,p)) for p in [w.beforeChoice,w.afterChoice,w.restoredChoice,w.transplantedChoice]] == [
    "legacy","current","legacy","current"]
subject = next(graph.subjects(RDF.type,w.ContextualWeight))
invalid = (subject,w.mean,Literal(42))
graph.add(invalid)
assert not validate(graph, shacl_graph=shapes)[0]
graph.remove(invalid)
if args.snapshot:
    # Keep the full lexical precision of measured doubles. RDFLib's pretty
    # Turtle writer can abbreviate them to six decimal places.
    prefixes = {"w": str(w), "prov": "http://www.w3.org/ns/prov#"}
    def term(value):
        if isinstance(value,URIRef):
            for prefix,space in prefixes.items():
                if str(value).startswith(space):
                    return prefix + ":" + str(value)[len(space):]
        return value.n3()
    parts = [f"@prefix {prefix}: <{space}> ." for prefix,space in prefixes.items()]
    for s in sorted(set(graph.subjects())):
        pairs = []
        for p in sorted(set(graph.predicates(s))):
            objects = ", ".join(sorted(term(o) for o in graph.objects(s,p)))
            pairs.append(("a" if p == RDF.type else term(p)) + " " + objects)
        parts.append(term(s) + " " + " ;\n    ".join(pairs) + " .")
    text = "\n\n".join(parts) + "\n"
    assert isomorphic(graph, Graph().parse(data=text, format="turtle"))
    with args.snapshot.open("x", encoding="utf-8") as output:
        output.write(text)
