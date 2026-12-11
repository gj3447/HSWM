"""Verify four pinned reversible SetReplace runs independently of the engine.

Each run begins with a native initialization event and applies exactly two
literal rewrite rules.  The checker reconstructs token occurrences and active
state from the event log.  It distinguishes an equal payload from an equal
token occurrence: the token emitted at step two must be newly generated even
though its ordered incidence equals the initialization payload.
"""

import argparse
import copy
import json
from pathlib import Path

from verify_engine import (
    UPSTREAM,
    event_table,
    match_inputs,
    rule_table,
    substitute,
    token_table,
)


RUN_IDS = ("reversible-00", "reversible-01", "reversible-10", "reversible-11")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def expected_bits(run_id):
    suffix = run_id.removeprefix("reversible-")
    require(len(suffix) == 2 and set(suffix) <= {"0", "1"}, f"invalid reversible case name {run_id}")
    return tuple(int(bit) for bit in suffix)


def verify_run(run):
    require(isinstance(run, dict) and run.get("id") in RUN_IDS, "invalid reversible run")
    name = run["id"]
    initial = run.get("initial")
    require(isinstance(initial, list) and len(initial) == 1, f"{name} needs one initial payload")
    payload = tuple(initial[0])
    x, y = expected_bits(name)
    require(payload == (10 + x, 20 + y), f"{name} initial payload differs from its case name")
    tokens = token_table(run.get("tokens"))
    rules = rule_table(run.get("rules"))
    require(len(rules) == 4, f"{name} must declare the same four literal XOR rules")
    events = event_table(run.get("events"), set(tokens), set(rules))
    require(sorted(events) == [0, 1, 2], f"{name} must have initialization plus two rewrites")
    init, first, second = (events[index] for index in (0, 1, 2))
    require(init["rule"] == -1 and init["generation"] == 0 and init["inputs"] == (),
            f"{name} has invalid initialization")
    require(len(init["outputs"]) == 1 and tokens[init["outputs"][0]] == payload,
            f"{name} initialization token differs from payload")
    require(first["rule"] in rules and second["rule"] in rules and
            first["generation"] == 1 and second["generation"] == 2,
            f"{name} has invalid rewrite generation")
    require(first["inputs"] == init["outputs"], f"{name} first rewrite must consume initialization")
    require(second["inputs"] == first["outputs"], f"{name} second rewrite must consume step-one token")
    require(len(first["outputs"]) == len(second["outputs"]) == 1, f"{name} rewrites must emit one token")

    active = set()
    producer = {}
    invalidated = {}
    for event_id in (0, 1, 2):
        event = events[event_id]
        if event_id == 0:
            active.update(event["outputs"])
            producer.update({token: 0 for token in event["outputs"]})
            continue
        require(all(token in active for token in event["inputs"]), f"{name} event {event_id} consumes inactive occurrence")
        patterns, outputs = rules[event["rule"]]
        bindings = match_inputs(patterns, tuple(tokens[token] for token in event["inputs"]), event_id)
        require(tuple(tokens[token] for token in event["outputs"]) ==
                tuple(substitute(pattern, bindings, f"{name} rule output") for pattern in outputs),
                f"{name} event {event_id} does not match its literal rule")
        for token in event["inputs"]:
            active.remove(token)
            require(token not in invalidated, f"{name} token is consumed twice")
            invalidated[token] = event_id
        for token in event["outputs"]:
            require(token not in producer, f"{name} output reuses an occurrence ID")
            producer[token] = event_id
            active.add(token)

    step_one = first["outputs"][0]
    step_two = second["outputs"][0]
    initial_token = init["outputs"][0]
    require(step_two != initial_token and tokens[step_two] == payload,
            f"{name} step-two payload must equal initial payload with a new occurrence ID")
    require(active == {step_two}, f"{name} must end with only the step-two token active")
    return {
        "id": name,
        "initial": payload,
        "step_one": tokens[step_one],
        "step_one_token": step_one,
        "step_two_token": step_two,
        "initial_token": initial_token,
        "rules": tuple((rules[index][0], rules[index][1]) for index in sorted(rules)),
        "producer": producer,
        "invalidated": invalidated,
        "active": active,
    }


def verify_reversible(raw):
    require(isinstance(raw, dict) and set(raw) == {"upstream", "runs"},
            "receipt must contain upstream and runs only")
    require(raw["upstream"] == UPSTREAM, "wrong pinned SetReplace revision")
    all_runs = raw["runs"]
    require(isinstance(all_runs, list), "runs must be a list")
    require(len(all_runs) == 4 and all(isinstance(run, dict) for run in all_runs), "four-run receipt required")
    runs = all_runs
    require([run["id"] for run in runs] == list(RUN_IDS),
            "receipt must contain four reversible cases in fixed order")
    checked = [verify_run(run) for run in runs]
    require(len({item["rules"] for item in checked}) == 1, "four runs must use identical literal rules")

    # A first-coordinate-only observer leaves both original x values possible.
    first_groups = {}
    for item in checked:
        first_groups.setdefault(item["step_one"][0], set()).add(item["initial"][0] - 10)
    require(len(first_groups) == 2 and all(values == {0, 1} for values in first_groups.values()),
            "step-one first-coordinate observations must leave x=0 and x=1 possible")

    # Full ordered incidence is a stronger observer.  It may recover x uniquely.
    full_groups = {}
    for item in checked:
        full_groups.setdefault(item["step_one"], set()).add(item["initial"][0] - 10)
    require(len(full_groups) == 4 and all(len(values) == 1 for values in full_groups.values()),
            "full step-one incidence must recover x independently")

    return {
        "upstream": UPSTREAM,
        "runs": tuple(item["id"] for item in checked),
        "firstCoordinateAmbiguity": {str(key): tuple(sorted(values)) for key, values in first_groups.items()},
        "fullIncidenceRecovery": {str(key): next(iter(values)) for key, values in full_groups.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    args = parser.parse_args()
    raw = json.loads(args.receipt.read_text(encoding="utf-8"))
    result = verify_reversible(raw)
    # The output token mutation is a source-corruption control, using the exact
    # pinned receipt as the source rather than a separate hand-written fixture.
    bad = copy.deepcopy(raw)
    index = next(i for i, run in enumerate(bad["runs"]) if run.get("id") == RUN_IDS[0])
    bad["runs"][index]["tokens"][bad["runs"][index]["events"][2]["outputs"][0]][0] ^= 1
    try:
        verify_reversible(bad)
    except ValueError:
        pass
    else:
        raise ValueError("accepted a corrupted source token")
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    main()
