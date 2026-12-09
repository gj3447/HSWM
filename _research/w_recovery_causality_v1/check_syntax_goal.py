"""Read the paired outcomes through SPARQL and test the checks on corrupted RDF copies."""
import argparse
from collections import Counter
import json
import subprocess
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Literal, Namespace

from syntax_bundle import BUNDLE, ROOT, project

HERE = Path(__file__).resolve().parent
A = Namespace("urn:hswm:upper-syntax-goal:v1:")


def check(path):
    graph = Graph().parse(path, format="json-ld")
    shapes = Graph().parse(HERE / "syntax-goal-shapes.ttl", format="turtle")
    valid, _, report = validate(graph, shacl_graph=shapes)
    if not valid:
        raise ValueError(report)
    sparql = (HERE / "syntax-goal.rq").read_text()
    rows = list(graph.query(sparql))
    archived = {arm: {} for arm in ("learned", "fixed", "fixedContextual", "rule")}
    for observation in graph.objects(A.experiment, A.checks):
        source = graph.value(observation, A.source, any=False)
        outputs = graph.value(source, A.forecasts, any=False)
        cjs = graph.value(observation, A.commonjs, any=False).toPython()
        esm = graph.value(observation, A.module, any=False).toPython()
        for arm, cases in archived.items():
            row = graph.value(outputs, A[arm], any=False)
            pred = graph.value(row, A.predictsPass, any=False).toPython()
            cases[source] = (pred == cjs, pred == esm)
    assert len(rows) == len(archived)
    if json.loads((ROOT / BUNDLE).read_bytes()) != project():
        raise ValueError("Native graph differs from the published receipt")

    def query(name):
        output = subprocess.check_output([ROOT / "src/hswm/effect-runtime/bin/hswm-workspace",
                                          "query", "w-syntax", name, "--checkout", ROOT], timeout=45)
        return [{k: v["value"] for k, v in row.items()} for row in json.loads(output)["result"]]

    native = {row["arm"]: [int(row[k]) for k in ("cases","commonjsCorrect","moduleCorrect","gained","lost")]
              for row in query("effects")}
    assert set(native) == set(archived)
    for arm, total, baseline, treated, gained, lost in rows:
        assert native[str(arm)] == list(map(int, [total, baseline, treated, gained, lost]))
        pairs = list(archived[str(arm)].values())
        assert len(pairs) == 15 and list(map(int, [total, baseline, treated, gained, lost])) == [
            len(pairs), sum(c for c, _ in pairs), sum(t for _, t in pairs),
            pairs.count((False, True)), pairs.count((True, False))]
        print(str(arm), int(total), int(baseline), int(treated), int(gained), int(lost))
    feedback = {row["arm"]: (row["bits"], row["active"], row["template"], int(row["correct"]), int(row["cases"]))
                for row in query("feedback")}
    scores = Counter()
    for replay in graph.objects(A.experiment, A.feedbackReplays):
        arm = str(graph.value(replay, A.arm))
        assert feedback.pop(arm) == (str(graph.value(replay, A.rewardBits)) or "EMPTY",
                                     str(graph.value(replay, A.routeActive)), str(graph.value(replay, A.routeTemplate)),
                                     int(graph.value(replay, A.correct)), int(graph.value(replay, A.cases)))
        if arm.startswith("within-branch-"):
            scores[int(graph.value(replay, A.correct))] += 1
    assert not feedback
    print("위임 대상별 보상 수를 보존한 배치의 정답 분포", dict(sorted(scores.items())))

    forecasts = sorted(graph.objects(A.experiment, A.pairedForecasts))
    measured = next(graph.objects(A.experiment, A.checks))
    source = graph.value(forecasts[0], A.source)
    foreign = next(graph.value(f, A.source) for f in forecasts if graph.value(f, A.source) != source)
    changes = [(forecasts[0], A.source, foreign),
               (measured, A.commonjs, Literal(not graph.value(measured, A.commonjs).toPython())),
               (A.experiment, A.newModelCalls, Literal(1))]
    for subject, predicate, value in changes:
        previous = graph.value(subject, predicate, any=False)
        graph.set((subject, predicate, value))
        if validate(graph, shacl_graph=shapes)[0]:
            raise ValueError("Accepted an invalid observation")
        graph.set((subject, predicate, previous))
    print("SHACL 통과 · 사례 교체, CommonJS 원 관측 뒤집기, 재생의 새 모델 호출 승격 거부")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    check(parser.parse_args().receipt)
