"""Join the portable presentation audit to the published native W graph. No model access."""
import hashlib
import json
import tempfile
import subprocess
from pathlib import Path

from pyshacl import validate
from rdflib import Dataset, Graph, Literal, Namespace, URIRef
from rdflib.namespace import PROV

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
AUDIT = "a88338892b100ec99860d4c9e0c598c46fb4fbf740dc7b95378ca62722000b4e"
ORIGINAL = "57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"
BUNDLE = ROOT / "ontology/development/HSWM_LIVE_W_2026-12-09.v1.json"
A = Namespace("urn:hswm:evidence-presentation-audit:")
ACTIVITY = A["20261209-root"]


def read_pinned(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Digest mismatch for {path.name}")
    return data


def main():
    receipts = ROOT / "evidence/hswm_live_w_2026-12-09"
    source = json.loads(read_pinned(receipts / (ORIGINAL + ".json"), ORIGINAL))
    audit = read_pinned(receipts / (AUDIT + ".jsonld"), AUDIT)
    read_pinned(BUNDLE, "3cb7af8208e5caed570400fbd8dbf96e807436c523d4c84a74875d25196935ef")
    dataset = Dataset(default_union=True)
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "projection"
        subprocess.run([ROOT / "src/hswm/effect-runtime/bin/hswm-kg-bundle", "project",
                        "--source", f"w-live={BUNDLE}", "--profile", "v2", "--output-dir", target],
                       check=True, stdout=subprocess.DEVNULL)
        dataset.parse(target / "dataset.nq", format="nquads")
    dataset.default_graph.parse(data=audit, format="json-ld")
    shapes = Graph().parse(HERE / "presentation-shapes.ttl", format="turtle")
    # Use the union explicitly so the standard validator can follow inter-graph provenance.
    graph = Graph()
    for triple in dataset.triples((None, None, None)):
        graph.add(triple)
    conforms, _, explanation = validate(graph, shacl_graph=shapes)
    if not conforms:
        raise ValueError(explanation)
    rows = list(graph.query((HERE / "presentation.rq").read_text()))
    expected = {(ep["case_id"], ep["arm"], ep["mode"], hop["trace_sha256"]):
                (hop["wire_request"], hop["action"], hop["revision"])
                for ep in source["episodes"] for hop in ep["hops"]}
    actual = {(str(r.caseId), str(r.arm), str(r.phase), str(r.trace)):
              (str(r.originalRequest), str(r.observed), int(r.revision)) for r in rows}
    if len(rows) != source["calls"] or actual != expected:
        raise ValueError("Rows differ from the source receipt")
    for predicate, count in [(A.requests, len(rows)), (A.observedBytes, sum(int(r.originalBytes) for r in rows)),
                             (A.candidateBytes, sum(int(r.candidateBytes) for r in rows))]:
        if graph.value(ACTIVITY, predicate, any=False) != Literal(count):
            raise ValueError("Incorrect audit total " + str(predicate))
    row = A["trained-train-luma-cargo-1"]
    for subject, predicate, value in [(ACTIVITY, A.newModelCalls, Literal(1)),
                                      (row, PROV.wasDerivedFrom, URIRef("urn:hswm:kg:node:sym:Concept:hswm-live-w-20261209-update-1"))]:
        previous = graph.value(subject, predicate, any=False)
        graph.set((subject, predicate, value))
        if validate(graph, shacl_graph=shapes)[0]:
            raise ValueError("Mutated observation accepted")
        graph.set((subject, predicate, previous))
    print("문항\t단계\t조건\tW 판본\t기대 행동\t관측 행동\t원래 바이트\t후보 바이트")
    for r in rows:
        print(*[r.caseId, r.phase, r.arm, r.revision, r.expected, r.observed, r.originalBytes, r.candidateBytes], sep="\t")
    print(f"검증 통과 · 원 실험 연결 {len(rows)}건 · 오류 주입 2종 거부")


if __name__ == "__main__":
    main()
