"""Independently verify SetReplace hypergraph-rewrite receipts for the forgetting comparison.

The receipt contains ordered token incidences and event references.  This verifier
does not call SetReplace.  It proves that the recorded events form valid local
rewrites under the declared rules, reconstructs active hypergraph states, and
checks the eight fixed comparison cases.  A current state can collapse distinct
initial markers in the erase cases.  The event/token provenance remains the only
record from which those markers can be recovered.
"""

import argparse
import json
from collections import deque
from pathlib import Path


UPSTREAM = "3249e17801931fdd24e3a9f6269443b86d5479ac"
VARIABLE = -1
ERASE_IDS = ("erase-7", "erase-8")
CARRY_IDS = ("carry-7", "carry-8")
JOIN_IDS = ("join-forward", "join-reverse")
SHAPE_IDS = ("shape-loop", "shape-edge")


def fail(message):
    raise ValueError(message)


def require(condition, message):
    if not condition:
        fail(message)


def integer(value, where):
    require(type(value) is int, f"{where} must be an integer")
    return value


def incidence(value, where):
    require(isinstance(value, list) and value, f"{where} must be a nonempty incidence")
    return tuple(integer(atom, f"{where}[{index}]") for index, atom in enumerate(value))


def token_table(tokens):
    require(isinstance(tokens, list) and tokens, "tokens must be a nonempty list")
    result = {}
    for index, entry in enumerate(tokens):
        if isinstance(entry, dict):
            require(set(entry) == {"id", "atoms"}, f"tokens[{index}] has unexpected fields")
            token_id = integer(entry["id"], f"tokens[{index}].id")
            atoms = incidence(entry["atoms"], f"tokens[{index}].atoms")
        else:
            token_id = index
            atoms = incidence(entry, f"tokens[{index}]")
        require(token_id not in result, f"duplicate token instance ID {token_id}")
        result[token_id] = atoms
    return result


def rule_table(rules):
    require(isinstance(rules, list) and rules, "rules must be a nonempty list")
    result = {}
    for index, entry in enumerate(rules):
        require(isinstance(entry, dict) and set(entry) == {"inputs", "outputs"},
                f"rules[{index}] must have inputs and outputs only")
        inputs = entry["inputs"]
        outputs = entry["outputs"]
        require(isinstance(inputs, list) and inputs, f"rules[{index}].inputs must be nonempty")
        require(isinstance(outputs, list) and outputs, f"rules[{index}].outputs must be nonempty")
        result[index] = (
            tuple(incidence(token, f"rules[{index}].inputs[{i}]") for i, token in enumerate(inputs)),
            tuple(incidence(token, f"rules[{index}].outputs[{i}]") for i, token in enumerate(outputs)),
        )
    return result


def event_table(events, token_ids, rule_ids):
    require(isinstance(events, list) and events, "events must be a nonempty list")
    result = {}
    for index, event in enumerate(events):
        require(isinstance(event, dict), f"events[{index}] must be an object")
        required = {"id", "rule", "inputs", "outputs", "generation"}
        require(required <= set(event), f"events[{index}] misses required fields")
        require(set(event) == required, f"events[{index}] has unexpected fields")
        event_id = integer(event["id"], f"events[{index}].id")
        rule = integer(event["rule"], f"events[{index}].rule")
        generation = integer(event["generation"], f"events[{index}].generation")
        require(generation >= 0, f"events[{index}].generation must be nonnegative")
        require(event_id not in result, f"duplicate event ID {event_id}")
        require(rule == -1 or rule in rule_ids, f"event {event_id} references unknown rule {rule}")
        inputs = tuple(integer(value, f"event {event_id}.inputs[{i}]") for i, value in enumerate(event["inputs"]))
        outputs = tuple(integer(value, f"event {event_id}.outputs[{i}]") for i, value in enumerate(event["outputs"]))
        require(len(set(inputs)) == len(inputs), f"event {event_id} repeats an input token")
        require(len(set(outputs)) == len(outputs), f"event {event_id} repeats an output token")
        require(all(value in token_ids for value in inputs + outputs), f"event {event_id} uses unknown token")
        result[event_id] = {"rule": rule, "inputs": inputs, "outputs": outputs, "generation": generation}
    return result


def substitute(pattern, bindings, where):
    output = []
    for atom in pattern:
        if atom < 0:
            require(atom in bindings, f"{where} has an unbound variable")
            output.append(bindings[atom])
        else:
            output.append(atom)
    return tuple(output)


def match_inputs(patterns, tokens, event_id):
    require(len(patterns) == len(tokens), f"event {event_id} uses wrong number of rule inputs")
    bindings = {}
    for pattern, actual in zip(patterns, tokens, strict=True):
        require(len(pattern) == len(actual), f"event {event_id} has wrong incidence arity")
        for expected, observed in zip(pattern, actual, strict=True):
            if expected < 0:
                if expected in bindings:
                    require(bindings[expected] == observed,
                            f"event {event_id} violates repeated variable binding")
                else:
                    bindings[expected] = observed
            else:
                require(expected == observed, f"event {event_id} does not match its rule")
    return bindings


def verify_run(run, expected_id):
    require(isinstance(run, dict), "run must be an object")
    require(run.get("id") == expected_id, f"expected run {expected_id}")
    if expected_id in ERASE_IDS + CARRY_IDS:
        marker = int(expected_id.rsplit("-", 1)[1])
        expected_initial = [[100, marker], [200, 200]]
    elif expected_id in JOIN_IDS:
        expected_initial = [[10, 1], [20, 1]]
    else:
        expected_initial = [[7, 7]] if expected_id == "shape-loop" else [[7, 8]]
    require(run.get("initial") == expected_initial, f"{expected_id} has an unexpected initial hypergraph")
    tokens = token_table(run.get("tokens"))
    rules = rule_table(run.get("rules"))
    events = event_table(run.get("events"), set(tokens), set(rules))
    require(0 in events and events[0]["rule"] == -1 and events[0]["generation"] == 0,
            f"{expected_id} must start at event 0/rule -1/generation 0")
    require(events[0]["inputs"] == (), f"{expected_id} initialization must consume no token")
    initial = tuple(incidence(value, f"{expected_id}.initial[{i}]") for i, value in enumerate(run["initial"]))
    require(tuple(tokens[token] for token in events[0]["outputs"]) == initial,
            f"{expected_id} initialization outputs differ from initial state")
    producer = {}
    active = set()
    state_before = {}
    state_after = {}
    parents = {}
    ordered = sorted(events)
    require(ordered == list(range(len(events))), f"{expected_id} event IDs must be contiguous from zero")
    for event_id in ordered:
        event = events[event_id]
        state_before[event_id] = tuple(sorted(active))
        if event_id == 0:
            require(not active, f"{expected_id} must initialize an empty active state")
            for token in event["outputs"]:
                require(token not in producer, f"{expected_id} initialization reuses an output token")
                producer[token] = event_id
                active.add(token)
            parents[event_id] = ()
        else:
            require(event["rule"] >= 0, f"{expected_id} only event zero may be initialization")
            require(all(token in active for token in event["inputs"]),
                    f"{expected_id} event {event_id} consumes an inactive token")
            require(all(token not in producer for token in event["outputs"]),
                    f"{expected_id} event {event_id} reuses a generated token")
            parent_events = tuple(sorted({producer[token] for token in event["inputs"]}))
            require(all(parent < event_id for parent in parent_events),
                    f"{expected_id} has a future/cyclic token dependency")
            expected_generation = 1 + max(events[parent]["generation"] for parent in parent_events)
            require(event["generation"] == expected_generation,
                    f"{expected_id} event {event_id} has wrong generation")
            patterns, outputs = rules[event["rule"]]
            binding = match_inputs(patterns, tuple(tokens[token] for token in event["inputs"]), event_id)
            require(tuple(tokens[token] for token in event["outputs"]) ==
                    tuple(substitute(pattern, binding, f"rule {event['rule']} output") for pattern in outputs),
                    f"{expected_id} event {event_id} outputs do not match substitution")
            active.difference_update(event["inputs"])
            active.update(event["outputs"])
            producer.update({token: event_id for token in event["outputs"]})
            parents[event_id] = parent_events
        state_after[event_id] = tuple(sorted(active))
    return {
        "id": expected_id,
        "initial": initial,
        "tokens": tokens,
        "rules": rules,
        "events": events,
        "parents": parents,
        "producer": producer,
        "state_before": state_before,
        "state_after": state_after,
        "final": tuple(sorted(tokens[token] for token in active)),
    }


def ancestors(parents, event_id):
    found = set()
    queue = deque(parents[event_id])
    while queue:
        current = queue.popleft()
        if current in found:
            continue
        found.add(current)
        queue.extend(parents[current])
    return found


def erase_or_carry(run, carry):
    expected_rules = (
        (((100, VARIABLE),), ((101, VARIABLE if carry else 1),)),
        (((101, VARIABLE),), ((102, VARIABLE),)),
        (((102, VARIABLE),), ((103, VARIABLE),)),
        (((103, VARIABLE),), ((104, VARIABLE),)),
    )
    require(run["rules"] == {index: value for index, value in enumerate(expected_rules)},
            f"{run['id']} has unexpected erase/carry rules")
    require(len(run["events"]) == 5, f"{run['id']} must have initialization plus four rewrites")
    require([run["events"][i]["rule"] for i in range(1, 5)] == [0, 1, 2, 3],
            f"{run['id']} has wrong rewrite sequence")
    require([run["events"][i]["generation"] for i in range(1, 5)] == [1, 2, 3, 4],
            f"{run['id']} must form a four-event causal chain")
    require(run["parents"][1] == (0,) and run["parents"][2] == (1,) and
            run["parents"][3] == (2,) and run["parents"][4] == (3,),
            f"{run['id']} has broken rewrite provenance")


def join(run, expected_first):
    expected_rules = {
        0: (((10, VARIABLE),), ((10, VARIABLE, VARIABLE),)),
        1: (((20, VARIABLE),), ((20, VARIABLE, VARIABLE),)),
        2: (((10, VARIABLE, VARIABLE), (20, VARIABLE, VARIABLE)), ((VARIABLE, VARIABLE, VARIABLE),)),
    }
    require(run["rules"] == expected_rules, f"{run['id']} has unexpected join rules")
    require(len(run["events"]) == 4, f"{run['id']} must have initialization plus three rewrites")
    first, second, final = (run["events"][i] for i in (1, 2, 3))
    require((first["rule"], second["rule"], final["rule"]) == (expected_first[0], expected_first[1], 2),
            f"{run['id']} has wrong independent-event order")
    require(first["generation"] == second["generation"] == 1 and final["generation"] == 2,
            f"{run['id']} has wrong join generations")
    require(run["parents"][1] == (0,) and run["parents"][2] == (0,) and
            run["parents"][3] == tuple(sorted((1, 2))), f"{run['id']} has wrong causal DAG")
    require(2 not in ancestors(run["parents"], 1) and 1 not in ancestors(run["parents"], 2),
            f"{run['id']} adds a false causal edge between independent events")


def shape(run, expected_unique_atoms):
    require(run["rules"] == {0: (((VARIABLE, -2),), ((VARIABLE, VARIABLE, VARIABLE),))},
            f"{run['id']} has an unexpected shape rule")
    require(len(run["events"]) == 2, f"{run['id']} must have initialization plus one rewrite")
    rewrite = run["events"][1]
    require((rewrite["rule"], rewrite["generation"], run["parents"][1]) == (0, 1, (0,)),
            f"{run['id']} has an unexpected shape event")
    initial_token = run["tokens"][run["events"][0]["outputs"][0]]
    require(len(set(initial_token)) == expected_unique_atoms,
            f"{run['id']} has the wrong initial unique-atom count")
    require(run["final"] == ((7, 7, 7),), f"{run['id']} has the wrong final active state")
    require(initial_token == tuple(run["initial"][0]),
            f"{run['id']} lost its initial history incidence")


def verify(receipt):
    require(isinstance(receipt, dict) and set(receipt) == {"upstream", "runs"},
            "receipt must contain upstream and runs only")
    require(receipt["upstream"] == UPSTREAM, "wrong pinned SetReplace revision")
    runs = receipt["runs"]
    require(isinstance(runs, list) and [run.get("id") for run in runs] ==
            [*ERASE_IDS, *CARRY_IDS, *JOIN_IDS, *SHAPE_IDS],
            "runs must be the eight fixed cases in order")
    verified = {run["id"]: verify_run(run, run["id"]) for run in runs}
    for run_id in ERASE_IDS:
        erase_or_carry(verified[run_id], False)
    for run_id in CARRY_IDS:
        erase_or_carry(verified[run_id], True)
    join(verified["join-forward"], (0, 1))
    join(verified["join-reverse"], (1, 0))
    shape(verified["shape-loop"], 1)
    shape(verified["shape-edge"], 2)

    erase_state = verified["erase-7"]["final"]
    require(erase_state == verified["erase-8"]["final"] == ((104, 1), (200, 200)),
            "erase comparison must converge to one current state")
    carry_7 = verified["carry-7"]["final"]
    carry_8 = verified["carry-8"]["final"]
    require(carry_7 == ((104, 7), (200, 200)) and carry_8 == ((104, 8), (200, 200)),
            "carry comparisons must preserve markers in current state")
    for run_id, marker in (("erase-7", 7), ("erase-8", 8)):
        initial_marker = verified[run_id]["tokens"][verified[run_id]["events"][0]["outputs"][0]][1]
        require(initial_marker == marker and marker not in {atom for token in erase_state for atom in token},
                "erase history must retain a marker unavailable from current state")
    require(verified["join-forward"]["final"] == verified["join-reverse"]["final"] == ((1, 1, 1),),
            "independent rewrite orders must converge to the same join state")
    return {
        "upstream": UPSTREAM,
        "runs": tuple(run["id"] for run in runs),
        "eraseCurrentState": erase_state,
        "carryCurrentStates": (carry_7, carry_8),
        "joinCurrentState": verified["join-forward"]["final"],
        "shapeCurrentState": verified["shape-loop"]["final"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    args = parser.parse_args()
    result = verify(json.loads(args.receipt.read_text(encoding="utf-8")))
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
