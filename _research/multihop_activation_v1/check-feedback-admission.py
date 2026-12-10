"""Check the portable common-trace W intervention with RDFLib, SHACL and the registered query."""
import argparse
import hashlib
import json
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, URIRef
from rdflib.namespace import PROV

HERE = Path(__file__).resolve().parent
F = Namespace("urn:hswm:evidence-feedback:v1:")


def check(path):
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == path.stem
    receipt = json.loads(raw)
    assert hashlib.sha256((HERE/"terminal-criteria.v1.jsonld").read_bytes()).hexdigest() == receipt["criterionSha256"]
    graph = Graph().parse(data=raw,format="json-ld")
    shapes = Graph().parse(HERE/"feedback-admission-shapes.ttl",format="turtle")
    def conform():
        return validate(graph,shacl_graph=shapes)[0]
    assert conform()
    rows = list(graph.query((HERE/"feedback-admission.rq").read_text()))
    expected = {r["arm"]:r for r in receipt["rows"]}
    assert len(rows) == len(expected) == 3 and set(expected) == {"observation","source-ids","literal"}
    for arm, reward, revision, used, choice, mean, trace, policy in rows:
        r = expected[str(arm)]
        assert (None if reward is None else int(reward),int(revision),str(used),str(choice)) == (r["reward"],r["revision"],r["executed"],r["nextChoice"])
        assert str(trace) == "urn:sha256:"+r["traceSha256"] and str(policy) == "urn:sha256:"+r["policySha256"]
        selected, = (s for s in r["scores"] if s["candidateId"] == r["executed"])
        assert float(mean) == selected["mean"]
        if r["reward"] is not None:
            assert (policy, PROV.wasDerivedFrom, URIRef("urn:sha256:"+r["outcomeSha256"])) in graph
            assert (policy, PROV.wasDerivedFrom, URIRef("urn:sha256:"+r["parentSha256"])) in graph
    assert [s["reward"] for s in receipt["normalTraining"]] == [1,1,0]
    assert [s["reason"] for s in receipt["normalTraining"]] == ["EXPECTED_LOCAL_EDGE","EXPECTED_LOCAL_EDGE","INCOMPLETE_LITERAL_CHAIN"]
    literal=expected["literal"]
    mutations=[(URIRef(literal["@id"]),F.responseSha256,Literal("0"*64)),
               (URIRef(literal["nextRead"]["@id"]),PROV.used,URIRef("urn:sha256:"+expected["source-ids"]["policySha256"])),
               (URIRef(literal["feedback"]["@id"]),F.reward,Literal(1))]
    for subject, prop, replacement in mutations:
        old=graph.value(subject,prop,any=False)
        assert old is not None and old != replacement
        graph.set((subject,prop,replacement));assert not conform(), prop
        graph.set((subject,prop,old))
    print(json.dumps({"triples":len(graph),"queryRows":len(rows),"refusedMutations":len(mutations),
                      "actualTrainingRewards":[s["reward"] for s in receipt["normalTraining"]]},indent=2))


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packet",type=Path)
    check(parser.parse_args().packet)
