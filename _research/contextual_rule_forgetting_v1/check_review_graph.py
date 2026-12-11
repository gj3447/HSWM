"""Validate the review projection and independently derive each decision from its RDF execution slots."""
import argparse
import gzip
from collections import defaultdict
from math import isclose, log, sqrt
from pathlib import Path
from hashlib import sha256

from pyshacl import validate
from rdflib import Graph, Namespace, RDF
from rdflib.compare import isomorphic

W = Namespace("urn:hswm:activation-history:")
PROV = Namespace("http://www.w3.org/ns/prov#")
HERE = Path(__file__).resolve().parent


def one(graph, subject, predicate):
    values = list(graph.objects(subject, predicate))
    if len(values) != 1:
        raise ValueError(f"Expected one {predicate} on {subject}, got {len(values)}")
    return values[0]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def stability_reason(graph, review, protocol, expected, evidence):
    controls = set(graph.objects(review, W.stabilityControl))
    if str(one(graph, protocol, W.method)) == "urn:hswm:rule-review:method:v1":
        require(not controls and graph.value(review, W.missingControls) is None, "Stability evidence on a v1 review")
        return None
    cases = defaultdict(dict)
    traces, ids = set(), set()
    include = one(graph, protocol, W.includeCandidate)
    exclude = one(graph, protocol, W.excludeCandidate)
    require(len({one(graph, p, W.wireConfig) for p in evidence | controls}) <= 1, "Mixed control wire configuration")
    for pair in evidence | controls:
        case, mode = one(graph, pair, W.case), str(one(graph, pair, W.mode))
        require(case in expected and mode not in cases[case], "Unknown case or duplicate control")
        require((mode == "complement") == (pair in evidence), "Mixed primary and control evidence")
        observation = one(graph, pair, W.observation)
        require(one(graph, observation, W.source) == one(graph, protocol, W.evaluator) and
                one(graph, pair, W.policy) == one(graph, protocol, W.policy) and
                one(graph, pair, W.rule) == one(graph, protocol, W.rule), "Control outside protocol")
        a, b = (one(graph, pair, pred) for pred in (W.firstExecution, W.secondExecution))
        if mode == "complement":
            slots = [one(graph, pair, W.included), one(graph, pair, W.excluded)]
            if int(one(graph, pair, W.includedSlot)) == 2:
                slots.reverse()
            require([a, b] == slots, "Primary execution order differs from inclusion slot")
        for t in (a, b):
            uid = one(graph, t, W.executionId)
            require(t not in traces and uid not in ids, "Reused stability trace or execution ID")
            require(one(graph, t, W.event) == one(graph, case, W.event) and
                    one(graph, t, W.policy) == one(graph, protocol, W.policy), "Mixed stability input")
            traces.add(t)
            ids.add(uid)
        left, right = (one(graph, t, W.candidate) for t in (a, b))
        require({left, right} <= {include, exclude}, "Unknown candidate")
        require((left == right) == (mode in ("repeat", "repeat-other")), "Wrong control exposure")
        natural = right if mode == "complement-reversed" else left
        if mode == "repeat-other":
            natural = exclude if left == include else include
        cases[case][mode] = (one(graph, a, W.prediction), one(graph, b, W.prediction), natural, observation)
    missing = order = repeat = baseline = 0
    for case in expected:
        samples = cases[case]
        require(len({v[2:] for v in samples.values()}) <= 1, "Order, natural candidate or gold mismatch")
        ab, ba, aa, bb = (samples.get(m) for m in ("complement", "complement-reversed", "repeat", "repeat-other"))
        missing += sum(v is None for v in (ba, aa, bb))
        order += int(bool(ab and ba and ab[:2] != (ba[1], ba[0])))
        repeat += int(any(v and v[0] != v[1] for v in (aa, bb)))
        baseline += int(bool(ab and any(v and v[0] == v[1] and v[0] != ab[i] for i, v in enumerate((aa, bb)))))
    checks = [(W.missingControls, missing, "MISSING_STABILITY_CONTROL"), (W.orderDisagreements, order, "ORDER_DEPENDENT"),
              (W.repeatDisagreements, repeat, "REPEAT_UNSTABLE"), (W.baselineDisagreements, baseline, "REPEAT_BASELINE_CHANGED")]
    for predicate, value, _ in checks:
        require(int(one(graph, review, predicate)) == value, "Wrong stability count: " + str(predicate))
    return next((reason for _, value, reason in checks if value), None)


def verify(graph):
    shapes = Graph().parse(HERE / "review-shapes.ttl")
    conforms, _, report = validate(graph, shacl_graph=shapes)
    require(conforms, report)
    reviews = set(graph.subjects(RDF.type, W.RuleReview))
    require(reviews, "No rule reviews")
    rows = list(graph.query((HERE / "review-decisions.rq").read_text()))
    require({r.review for r in rows} == reviews and len(rows) == len(reviews), "Decision query coverage")
    pairs = list(graph.query((HERE / "review-pairs.rq").read_text()))
    for row in rows:
        protocol = one(graph, row.review, W.protocol)
        rule = one(graph, protocol, W.rule)
        body = str(one(graph, rule, W.text)).encode()
        require(str(row.source) == "urn:sha256:" + sha256(body).hexdigest(), "Original source digest")
        for role in graph.objects(rule, W.role):
            value = str(one(graph, role, W.text)).encode()
            require(str(one(graph, role, W.content)) == "urn:sha256:" + sha256(value).hexdigest(), "Role content digest")
        included = list(graph.items(one(graph, protocol, W.includeFrames)))
        excluded = list(graph.items(one(graph, protocol, W.excludeFrames)))
        require(included.count(rule) == 1 and rule not in excluded and [f for f in included if f != rule] == excluded,
                "Frame order or optional rule mismatch")
        require(set(graph.objects(protocol, W.mandatoryFrame)).issubset(excluded) and len(set(included)) == len(included), "Invalid mandatory or duplicate frame")
        for frame in included:
            text = str(one(graph, frame, W.text)).encode()
            require(str(one(graph, frame, W.content)) == "urn:sha256:" + sha256(text).hexdigest(), "Frame content digest")
        expected = set(graph.objects(protocol, W.case))
        actual = [r for r in pairs if r.review == row.review]
        require(len(actual) == len(expected) and {r.case for r in actual} == expected, "Every planned case must appear exactly once")
        evidence = set(graph.objects(row.review, PROV.wasDerivedFrom))
        missing = set(graph.objects(row.review, W.missingCase))
        require(missing == {r.case for r in actual if str(r.result) == "MISSING"}, "Incorrect missing-case links")
        require(len(evidence) == len(actual) - len(missing) == int(row.complete) and len(missing) == int(row.missing), "Pair coverage counts")
        require(len({one(graph, p, W.wireConfig) for p in evidence}) <= 1, "Mixed wire configurations")
        groups = defaultdict(list)
        counts = dict.fromkeys(["INCLUDE_ONLY", "EXCLUDE_ONLY", "BOTH_PASS", "BOTH_FAIL"], 0)
        off_failed = on_failed = False
        traces, execution_ids = set(), set()
        for pair in evidence:
            case = one(graph, pair, W.case)
            require(case in expected and one(graph, pair, W.policy) == one(graph, protocol, W.policy) and
                    one(graph, pair, W.rule) == rule, "Foreign pair in review")
            on, off = one(graph, pair, W.included), one(graph, pair, W.excluded)
            ids = {one(graph, t, W.executionId) for t in (on, off)}
            require(not traces.intersection((on, off)) and len(ids) == 2 and not execution_ids.intersection(ids), "Reused execution")
            traces.update((on, off))
            execution_ids.update(ids)
            require(all(int(one(graph, t, W.promptBytes)) > 0 for t in (on, off)), "Missing measured prompt size")
            gold = one(graph, one(graph, pair, W.observation), W.observed)
            a = int(one(graph, on, W.prediction) == gold)
            b = int(one(graph, off, W.prediction) == gold)
            groups[str(one(graph, case, W.group))].append(a - b)
            counts[{(1, 1): "BOTH_PASS", (0, 0): "BOTH_FAIL", (1, 0): "INCLUDE_ONLY", (0, 1): "EXCLUDE_ONLY"}[a, b]] += 1
            if one(graph, case, W.protected).toPython():
                off_failed |= b == 0
                on_failed |= a == 0
        require(len(groups) == int(row.groups), "Invalid independent group count")
        require(all(int(one(graph, row.review, W[k])) == v for k, v in counts.items()), "Invalid transition counts")
        margin = float(one(graph, protocol, W.minimumEffect))
        decision, reason = "HOLD", "INTERVAL_OVERLAPS_MARGIN"
        if groups:
            require(isclose(float(row.pairMean), (counts["INCLUDE_ONLY"] - counts["EXCLUDE_ONLY"]) / len(evidence), abs_tol=1e-12), "Raw pair mean mismatch")
            delta = sum(sum(g) / len(g) for g in groups.values()) / len(groups)
            width = sqrt(2 * log(40) / len(groups))
            lower, upper = max(-1, delta - width), min(1, delta + width)
            require(all(v is not None and isclose(float(v), k, abs_tol=1e-12)
                        for v, k in [(row.delta, delta), (row.lower, lower), (row.upper, upper)]), "Paired interval mismatch")
            if upper < -margin:
                reason = "PROTECTED_EXCLUSION_FAILED" if off_failed else "NEGATIVE_PAIRED_EFFECT"
                if not off_failed:
                    decision = "WEAKEN_CANDIDATE"
            if lower > margin:
                reason = "PROTECTED_INCLUSION_FAILED" if on_failed else "POSITIVE_PAIRED_EFFECT"
                if not on_failed:
                    prior = graph.value(protocol, W.priorPolicy)
                    if prior:
                        current = one(graph, protocol, W.policy)
                        require(all(one(graph, current, attr) == one(graph, prior, attr)
                                    for attr in [W.uid, W.lineage, W.schemaVersion]) and
                                int(one(graph, prior, W.revision)) < int(row.revision), "Prior policy revision mismatch")
                        require(float(one(graph, protocol, W.priorMean)) > float(one(graph, protocol, W.currentMean)), "No evidence of prior weakening")
                    decision = "REACTIVATE_CANDIDATE" if prior else "STRENGTHEN_CANDIDATE"
        else:
            require(row.pairMean is None and row.delta is None and row.lower is None and row.upper is None, "Empty review must have no effect estimate")
        instability = stability_reason(graph, row.review, protocol, expected, evidence)
        if instability:
            decision, reason = "HOLD", instability
        if missing:
            decision, reason = "HOLD", "MISSING_PAIR"
        require((str(row.decision), str(row.reason)) == (decision, reason), "Decision differs from its evidence")
        print(f"{decision} {reason}: {row.complete}/{len(expected)} pairs, {row.groups} groups, delta={row.delta}")
    return shapes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+", type=Path, help="Local native JSON-LD exports, N-Triples, or a pinned .nt.gz run")
    parser.add_argument("--output", type=Path, help="Write a new lossless N-Triples union for queries")
    args = parser.parse_args()
    graph = Graph()
    for path in args.inputs:
        if path.suffixes[-2:] == [".nt", ".gz"]:
            with gzip.open(path, "rb") as source:
                graph.parse(source=source, format="nt")
        else:
            graph.parse(path, format="json-ld" if path.suffix == ".jsonld" else "nt")
    shapes = verify(graph)
    pair = next(graph.subjects(RDF.type, W.RuleComparison), None)
    if pair:
        # A valid, but reversed, endpoint must fail on a nonempty SHACL target.
        on, off = one(graph, pair, W.included), one(graph, pair, W.excluded)
        graph.set((pair, W.included, off))
        graph.set((pair, W.excluded, on))
        require(not validate(graph, shacl_graph=shapes, focus_nodes=[pair])[0], "Reversed execution roles passed SHACL")
        graph.set((pair, W.included, on))
        graph.set((pair, W.excluded, off))
    if args.output:
        data = graph.serialize(format="nt")
        require(isomorphic(graph, Graph().parse(data=data, format="nt")), "Lossy RDF export")
        with args.output.open("x", encoding="utf-8") as output:
            output.write(data)


if __name__ == "__main__":
    main()
