"""Differentially verify the RDF projection of the pinned SetReplace receipt.

The raw receipt is the authoritative execution record.  This checker checks
identity, ordered incidence, active-token lifecycle, rewrite events, direct
causal dependencies, observer bounds, and the two structural controls.  It
does not infer a physical interpretation from a valid projection.
"""

import argparse
import gzip
import json
from collections import defaultdict, deque
from pathlib import Path

from rdflib import Literal, Namespace, RDF, URIRef
from rdflib.namespace import PROV
from rdflib.term import Literal as LiteralTerm


S = Namespace("urn:hswm:setreplace-study:")
RUNS = ("erase-7", "erase-8", "carry-7", "carry-8", "join-forward", "join-reverse",
        "shape-loop", "shape-edge", "reversible-00", "reversible-01", "reversible-10", "reversible-11")
MARKED = ("erase-7", "erase-8", "carry-7", "carry-8")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def one(graph, subject, predicate, message):
    values = list(graph.objects(subject, predicate))
    require(len(values) == 1, message)
    return values[0]


def literal(value, message):
    require(isinstance(value, LiteralTerm), message)
    return value.toPython()


def integer(value, message):
    item = literal(value, message)
    require(type(item) is int, message)
    return item


def boolean(value, message):
    item = literal(value, message)
    require(type(item) is bool, message)
    return item


def string(value, message):
    item = literal(value, message)
    require(isinstance(item, str), message)
    return item


def members(graph, subject, predicate):
    return list(graph.objects(subject, predicate))


def typed(graph, kind):
    return set(graph.subjects(RDF.type, kind))


def sorted_positions(graph, objects, message):
    rows = []
    for item in objects:
        rows.append((integer(one(graph, item, S.position, message), message), item))
    positions = [position for position, _ in rows]
    require(sorted(positions) == list(range(len(rows))), message)
    return [item for _, item in sorted(rows)]


def run_by_name(graph):
    result = {}
    for run in typed(graph, S.Run):
        name = string(one(graph, run, S.caseName, "run has no unique caseName"), "caseName")
        require(name not in result, f"duplicate Run caseName {name}")
        result[name] = run
    require(set(result) == set(RUNS), "RDF Run case names differ from raw receipt")
    return result


def raw_tokens(run):
    items = run["tokens"]
    if items and isinstance(items[0], dict):
        result = {item["id"]: tuple(item["atoms"]) for item in items}
    else:
        result = {index: tuple(item) for index, item in enumerate(items)}
    require(len(result) == len(items), f"{run['id']} has duplicate raw token IDs")
    return result


def raw_events(run):
    result = {event["id"]: event for event in run["events"]}
    require(len(result) == len(run["events"]), f"{run['id']} has duplicate raw event IDs")
    require(sorted(result) == list(range(len(result))), f"{run['id']} event IDs are not contiguous")
    return result


def expected_lifecycle(run):
    tokens = raw_tokens(run)
    events = raw_events(run)
    creator, invalidator = {}, {}
    active = set()
    parents = {}
    for event_id in sorted(events):
        event = events[event_id]
        if event_id == 0:
            require(event["rule"] == -1 and event["inputs"] == [], f"{run['id']} bad initialization")
            for token in event["outputs"]:
                require(token not in creator, f"{run['id']} duplicate initial token")
                creator[token] = event_id
                active.add(token)
            parents[event_id] = set()
            continue
        require(all(token in active for token in event["inputs"]), f"{run['id']} consumes inactive token")
        parents[event_id] = {creator[token] for token in event["inputs"]}
        for token in event["inputs"]:
            invalidator[token] = event_id
            active.remove(token)
        for token in event["outputs"]:
            require(token not in creator, f"{run['id']} regenerates token instance")
            creator[token] = event_id
            active.add(token)
    require(set(creator) == set(tokens), f"{run['id']} raw token set is not generated")
    return tokens, events, creator, invalidator, active, parents


def verify_run(graph, run_node, run):
    token_values, events, producer, invalidator, active, parents = expected_lifecycle(run)
    tokens = {integer(one(graph, node, S.tokenIndex, "tokenIndex"), "tokenIndex"): node
              for node in typed(graph, S.Token)
              if one(graph, node, S.run, "token run") == run_node}
    require(set(tokens) == set(token_values), f"{run['id']} token IDs differ")
    event_nodes = {integer(one(graph, node, S.eventIndex, "eventIndex"), "eventIndex"): node
                   for node in typed(graph, S.Event)
                   if one(graph, node, S.run, "event run") == run_node}
    require(set(event_nodes) == set(events), f"{run['id']} event IDs differ")
    rules = {integer(one(graph, node, S.ruleIndex, "ruleIndex"), "ruleIndex"): node
             for node in members(graph, run_node, S.usesRule)}
    require(set(rules) == set(range(len(run["rules"]))), f"{run['id']} rule IDs differ")

    for token_id, token_node in tokens.items():
        require(one(graph, token_node, PROV.wasGeneratedBy, "token generator") == event_nodes[producer[token_id]],
                f"{run['id']} token {token_id} wrong producer")
        observed_invalidators = members(graph, token_node, PROV.wasInvalidatedBy)
        expected = [] if token_id not in invalidator else [event_nodes[invalidator[token_id]]]
        require(observed_invalidators == expected, f"{run['id']} token {token_id} wrong invalidator")
        require(boolean(one(graph, token_node, S.activeAtEnd, "activeAtEnd"), "activeAtEnd") == (token_id in active),
                f"{run['id']} token {token_id} wrong end activity")
        args = sorted_positions(graph, members(graph, token_node, S.argument),
                                f"{run['id']} token {token_id} argument positions")
        atoms = tuple(integer(one(graph, argument, S.atom, "argument atom"), "argument atom") for argument in args)
        require(atoms == token_values[token_id], f"{run['id']} token {token_id} incidence differs")

    for rule_index, rule_node in rules.items():
        expected = run["rules"][rule_index]
        for label, predicate in (("inputs", S.lhs), ("outputs", S.rhs)):
            patterns = sorted_positions(graph, members(graph, rule_node, predicate),
                                        f"{run['id']} rule {rule_index} {label} positions")
            observed = []
            for pattern in patterns:
                args = sorted_positions(graph, members(graph, pattern, S.argument),
                                        f"{run['id']} rule {rule_index} pattern arguments")
                observed.append(list(integer(one(graph, argument, S.atom, "pattern atom"), "pattern atom")
                                     for argument in args))
            require(observed == expected[label], f"{run['id']} rule {rule_index} {label} differs")

    for event_id, event_node in event_nodes.items():
        raw = events[event_id]
        require(integer(one(graph, event_node, S.generation, "generation"), "generation") == raw["generation"],
                f"{run['id']} event {event_id} generation differs")
        applied = members(graph, event_node, S.appliedRule)
        if event_id == 0:
            require(applied == [], f"{run['id']} initialization has an applied rule")
        else:
            require(applied == [rules[raw["rule"]]], f"{run['id']} event {event_id} rule differs")
        inputs = sorted_positions(graph, members(graph, event_node, S.inputSlot),
                                  f"{run['id']} event {event_id} input slots")
        outputs = sorted_positions(graph, members(graph, event_node, S.outputSlot),
                                   f"{run['id']} event {event_id} output slots")
        observed_inputs = [one(graph, slot, S.token, "input token") for slot in inputs]
        observed_outputs = [one(graph, slot, S.token, "output token") for slot in outputs]
        require(observed_inputs == [tokens[token] for token in raw["inputs"]],
                f"{run['id']} event {event_id} ordered inputs differ")
        require(observed_outputs == [tokens[token] for token in raw["outputs"]],
                f"{run['id']} event {event_id} ordered outputs differ")
        require(set(members(graph, event_node, PROV.used) ) == set(observed_inputs),
                f"{run['id']} event {event_id} prov:used differs")
        require({event_nodes[parent] for parent in parents[event_id]} ==
                set(members(graph, event_node, PROV.wasInformedBy)),
                f"{run['id']} event {event_id} direct dependencies differ")

    return tokens, event_nodes, active


def observer_rows(graph, run_node):
    rows = []
    for result in typed(graph, S.ObserverResult):
        if one(graph, result, S.run, "observer run") != run_node:
            continue
        row = {
            "strategy": string(one(graph, result, S.strategy, "observer strategy"), "observer strategy"),
            "budget": integer(one(graph, result, S.budget, "observer budget"), "observer budget"),
            "found": boolean(one(graph, result, S.found, "observer found"), "observer found"),
        }
        marker = members(graph, result, S.marker)
        require(len(marker) <= 1, "observer duplicate marker")
        if marker:
            row["marker"] = integer(marker[0], "observer marker")
        rows.append(row)
    return rows


def verify_observers(graph, runs):
    for name in MARKED:
        rows = observer_rows(graph, runs[name])
        require(len(rows) == 6, f"{name} needs current/0 plus history/0..4")
        observed = {(r["strategy"], r["budget"]): r for r in rows}
        expected_keys = {("current", 0)} | {("history", value) for value in range(5)}
        require(set(observed) == expected_keys, f"{name} observer budgets differ")
        marker = int(name.rsplit("-", 1)[1])
        carry = name.startswith("carry")
        for key, row in observed.items():
            required = carry or key == ("history", 4)
            require(row["found"] == required, f"{name} {key} observer result differs")
            if required:
                require(row.get("marker") == marker, f"{name} {key} wrong recovered marker")
            else:
                require("marker" not in row, f"{name} {key} has spurious marker")
    require(sum(len(observer_rows(graph, node)) for node in runs.values()) == 24,
            "observer rows must belong only to the four marked runs")


def verify_comparisons(graph, runs):
    comparisons = typed(graph, S.Comparison)
    require(len(comparisons) >= 1, "missing HSWM comparison record")
    for comparison in comparisons:
        status = string(one(graph, comparison, S.status, "comparison status"), "comparison status")
        require(status in {"OBSERVED_ANALOGY", "MECHANISM_DIFFERS", "NOT_TESTED"}, "invalid comparison status")
        left = one(graph, comparison, S.leftEvidence, "left evidence")
        right = one(graph, comparison, S.rightEvidence, "right evidence")
        require(left != right, "comparison cannot cite one node for both sides")
        require(one(graph, comparison, S.criterion, "criterion") is not None and
                one(graph, comparison, S.limitation, "limitation") is not None,
                "comparison lacks boundary")
        require(isinstance(left, URIRef) and isinstance(right, URIRef) and
                (left, RDF.type, None) in graph and (right, RDF.type, None) in graph,
                "unresolved comparison evidence")


def check_projection(graph, raw):
    require(isinstance(raw, dict) and raw.get("upstream") is not None and isinstance(raw.get("runs"), list),
            "raw receipt has wrong top-level form")
    require(graph is not None, "graph is required")
    runs_by_name = {run["id"]: run for run in raw["runs"]}
    require(tuple(runs_by_name) == RUNS, "raw run order differs")
    rdf_runs = run_by_name(graph)
    require(set(rdf_runs) == set(runs_by_name), "RDF/raw run identities differ")
    details = {name: verify_run(graph, rdf_runs[name], runs_by_name[name]) for name in RUNS}
    verify_observers(graph, rdf_runs)
    verify_comparisons(graph, rdf_runs)

    # The lifecycle checks above establish final active token identity.  Compare
    # the raw states through their token incidences without naming graph IRIs.
    for name, (tokens, _, active) in details.items():
        state = []
        for token_id in sorted(active):
            args = sorted_positions(graph, members(graph, tokens[token_id], S.argument), "final argument")
            state.append(tuple(integer(one(graph, arg, S.atom, "final atom"), "final atom") for arg in args))
        expected = sorted(raw_tokens(runs_by_name[name])[token] for token in expected_lifecycle(runs_by_name[name])[4])
        require(sorted(state) == expected, f"{name} final active state differs")
    return {"runs": RUNS, "observerRows": 24, "tokens": sum(len(raw_tokens(run)) for run in raw["runs"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("graph", type=Path)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("reversible", type=Path)
    args = parser.parse_args()
    from rdflib import Graph
    graph = Graph().parse(data=gzip.decompress(args.graph.read_bytes()), format="nt") if args.graph.suffix==".gz" else Graph().parse(args.graph)
    raw = json.loads(args.receipt.read_text(encoding="utf-8"))
    raw["runs"].extend(json.loads(args.reversible.read_bytes())["runs"])
    print(json.dumps(check_projection(graph, raw), ensure_ascii=False))


if __name__ == "__main__":
    main()
