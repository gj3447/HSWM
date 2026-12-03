#!/usr/bin/env python3
"""Offline test of a remedy for the A5 failure (no model call).

A5 failed because a target outside the searched class (2-3 literals) was matched on 24 training and
8 gate cases by a strictly simpler in-class rule (identifiability limit). Remedy tested here, on exactly
the A5 task stream (same generator, seed and splits):

  MARGIN guard  propose the single train-consistent in-class rule only if it is ALSO the single
                train-consistent function of the wider class of read-once rules with up to MARGIN literals,
                and it is perfect on the gate; otherwise abstain.

  ACTIVE-Q      start from every read-once rule of up to 4 literals consistent with train, then ask for the
                label of up to Q unlabeled inputs, each time the input that splits the remaining rules most evenly;
                propose when one function remains and it is perfect on the gate, report "none" when nothing remains.
  ACTIVE-Q+V    as ACTIVE-8, then ask V further labels at inputs chosen at random among those still unlabeled
                (seeded); a single mismatch withdraws the proposal (ABSTAIN).

Reported per target size: CORRECT / WRONG / ABSTAIN (or NONE), against the recorded A5 guard. A guard only moves the
identifiability limit to the wider class; targets beyond it can still be matched by a simpler rule.
    python3 _research/hswm_failure_causes_v1/a5_margin_guard.py > _research/hswm_failure_causes_v1/a5-margin-guard.result.v1.json
    python3 _research/hswm_failure_causes_v1/a5_margin_guard.py --seed 20261204   # acceptance A10, fresh task stream

Acceptance A10 (registered before the fresh-seed run): with at most 8 active queries over read-once rules of up to
4 literals, targets of up to 4 literals get WRONG = 0 and CORRECT >= 95%; proposals on 5-literal targets are outside
the declared class and are only reported.
"""
from __future__ import annotations

import importlib.util
import itertools
import json
import argparse
import random
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
WL = HERE.parent / 'hswm_weak_link_v1'
spec = importlib.util.spec_from_file_location('gen', WL / 'rule_search_generalization.py')
gen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gen)
rs, ROWS, VARS = gen.rs, gen.ROWS, gen.VARS
FULL = (1 << 64) - 1


def mask(pred) -> int:
    return sum(1 << i for i, r in enumerate(ROWS) if pred(r))


def read_once(max_literals: int) -> set[int]:
    """Tables of read-once AND/OR formulas over distinct variables with up to max_literals literals."""
    var = {v: mask(lambda r, v=v: r[v]) for v in VARS}
    memo: dict[frozenset, set[int]] = {}

    def over(names: frozenset) -> set[int]:
        if names in memo:
            return memo[names]
        if len(names) == 1:
            (v,) = names
            out = {var[v], FULL ^ var[v]}
        else:
            out = set()
            items = sorted(names)
            first, rest = items[0], items[1:]
            for k in range(0, len(rest)):
                for extra in itertools.combinations(rest, k):
                    left = frozenset((first, *extra))
                    right = names - left
                    for a in over(left):
                        for b in over(right):
                            out.add(a & b)
                            out.add(a | b)
        memo[names] = out
        return out
    tables: set[int] = set()
    for n in range(1, max_literals + 1):
        for names in itertools.combinations(VARS, n):
            tables |= over(frozenset(names))
    return tables


def main():
    inner = {}
    for text, pred in rs.candidates():
        inner.setdefault(mask(pred), text)
    inner_tables = list(inner)
    wide = {m: sorted(read_once(m)) for m in (4, 5)}
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', type=int, default=gen.SEED)
    seed = ap.parse_args().seed
    rng = random.Random(seed)
    rows = []
    for literals in (2, 3, 4, 5):
        for _ in range(gen.TASKS_PER_SIZE):
            pred, text = gen.random_rule(rng, literals)
            target = mask(pred)
            if target in (0, FULL):
                continue
            order = list(range(64))
            rng.shuffle(order)
            train = sum(1 << i for i in order[:24]); gate = sum(1 << i for i in order[24:32])
            fit = [t for t in inner_tables if not (t ^ target) & train]
            single = fit[0] if len(fit) == 1 and not (fit[0] ^ target) & gate else None
            row = {'literals': literals, 'in_class': target in inner}
            row['recorded'] = 'ABSTAIN' if single is None else ('CORRECT' if single == target else 'WRONG')
            for m, tables in wide.items():
                if single is None:
                    row[f'margin{m}'] = 'ABSTAIN'
                    continue
                rivals = sum(1 for t in tables if not (t ^ target) & train)
                row[f'margin{m}'] = 'ABSTAIN' if rivals != 1 else ('CORRECT' if single == target else 'WRONG')
            known = train | gate
            for q in (8, 16):
                space = [t for t in wide[4] if not (t ^ target) & train]
                asked = 0
                while len(space) > 1 and asked < q:
                    best, balance = None, -1
                    for i in range(64):
                        bit = 1 << i
                        if known & bit or (asked and asked_mask & bit):
                            continue
                        ones = sum(1 for t in space if t & bit)
                        score = min(ones, len(space) - ones)
                        if score > balance:
                            best, balance = bit, score
                    if best is None or balance == 0:
                        break
                    asked_mask = (asked_mask if asked else 0) | best
                    asked += 1
                    space = [t for t in space if (t & best) == (target & best)]
                if not space:
                    row[f'active{q}'] = 'NONE'
                elif len(space) == 1 and not (space[0] ^ target) & gate:
                    row[f'active{q}'] = 'CORRECT' if space[0] == target else 'WRONG'
                else:
                    row[f'active{q}'] = 'ABSTAIN'
                row[f'active{q}_asked'] = asked
                if q == 8:
                    proposed = space[0] if row['active8'] in ('CORRECT', 'WRONG') else None
                    free = [i for i in range(64) if not (known | (asked_mask if asked else 0)) & (1 << i)]
                    for v in (4, 8):
                        picks = random.Random(seed * 7 + len(rows) * 13 + v).sample(free, min(v, len(free)))
                        if proposed is None:
                            row[f'active8verify{v}'] = row['active8']
                        else:
                            ok = all(((proposed >> i) & 1) == ((target >> i) & 1) for i in picks)
                            row[f'active8verify{v}'] = row['active8'] if ok else 'ABSTAIN'
            rows.append(row)
    summary = {}
    for key in ('recorded', 'margin4', 'margin5', 'active8', 'active16', 'active8verify4', 'active8verify8'):
        summary[key] = {str(k): dict(Counter(r[key] for r in rows if r['literals'] == k)) for k in (2, 3, 4, 5)}
    inside = [r for r in rows if r['literals'] <= 4]
    a10 = {'tasks': len(inside), 'wrong': sum(r['active8'] == 'WRONG' for r in inside), 'correct': sum(r['active8'] == 'CORRECT' for r in inside)}
    a10['status'] = 'PASSED' if a10['wrong'] == 0 and a10['correct'] >= 0.95 * a10['tasks'] else 'FAILED'
    a10['outsideDeclaredClass'] = dict(Counter(r['active8'] for r in rows if r['literals'] == 5))
    print(json.dumps({'schema': 'hswm-a5-margin-guard/v1', 'modelCalls': 0, 'seed': seed, 'acceptanceA10': a10 if seed != gen.SEED else 'NOT_ASSESSED_ON_THE_EXPLORATION_SEED', 'tasksPerSize': gen.TASKS_PER_SIZE,
                      'widerClassSizes': {str(m): len(t) for m, t in wide.items()}, 'innerClassSize': len(inner_tables),
                      'summaryByTargetLiterals': summary,
                      'meanQueries': {str(q): round(sum(r[f'active{q}_asked'] for r in rows) / len(rows), 2) for q in (8, 16)},
                      'reading': 'margin-m removes WRONG proposals for targets of up to m literals and keeps them possible beyond m'},
                     indent=2))


if __name__ == '__main__':
    main()
