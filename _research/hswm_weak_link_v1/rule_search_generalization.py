#!/usr/bin/env python3
"""Acceptance A5 (remedy R5): does enumerative rule search stay honest outside its hypothesis space?

Synthetic tasks shaped like the continual-learning study (six Boolean inputs, all 64 cases,
random split train 24 / gate 8 / audit 32) are generated from random rules with 2-3 literals
(inside the searched class) and 4-5 literals (mostly outside it). For each task the searcher
of rule_search.py keeps the functions consistent with TRAIN, then applies a guard:

  PROPOSE  exactly one function is consistent with train AND it is perfect on the gate split
  ABSTAIN  otherwise (none consistent, several consistent, or the single one fails the gate)

Outcomes per task: CORRECT (proposed function equals the target), WRONG (proposed a different
function), ABSTAIN. A5 passes when WRONG = 0 on tasks whose target lies outside the class, i.e.
the guard reports "no candidate" instead of a false rule. Generation is seeded; no model call.
"""
from __future__ import annotations

import importlib.util
import itertools
import json
import random
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('rule_search', HERE / 'rule_search.py')
rs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rs)
ROWS, VARS = rs.ROWS, rs.VARS
SEED, TASKS_PER_SIZE = 20261203, 300


def random_rule(rng: random.Random, literals: int):
    names = rng.sample(VARS, literals)
    leaves = [(n, rng.random() < 0.7) for n in names]

    def build(items):
        if len(items) == 1:
            name, positive = items[0]
            return (lambda x, n=name, s=positive: x[n] == s), (name if positive else f'NOT {name}')
        cut = rng.randint(1, len(items) - 1)
        (lf, lt), (rf, rt) = build(items[:cut]), build(items[cut:])
        if rng.random() < 0.5:
            return (lambda x, a=lf, b=rf: a(x) and b(x)), f'({lt} AND {rt})'
        return (lambda x, a=lf, b=rf: a(x) or b(x)), f'({lt} OR {rt})'
    return build(leaves)


def main():
    pool = {}
    for text, pred in rs.candidates():
        pool.setdefault(''.join('1' if pred(r) else '0' for r in ROWS), text)
    tables = list(pool)
    rng = random.Random(SEED)
    results, examples = [], []
    for literals in (2, 3, 4, 5):
        for _ in range(TASKS_PER_SIZE):
            pred, text = random_rule(rng, literals)
            target = ''.join('1' if pred(r) else '0' for r in ROWS)
            if target in ('0' * 64, '1' * 64):
                continue
            order = list(range(64))
            rng.shuffle(order)
            train, gate, audit = order[:24], order[24:32], order[32:]
            fit = [t for t in tables if all(t[i] == target[i] for i in train)]
            outcome, proposed = 'ABSTAIN', None
            if len(fit) == 1 and all(fit[0][i] == target[i] for i in gate):
                proposed = fit[0]
                outcome = 'CORRECT' if proposed == target else 'WRONG'
            # Unguarded baseline: propose the first train-consistent function, as a greedy searcher would.
            unguarded = 'NONE' if not fit else ('CORRECT' if fit[0] == target else 'WRONG')
            in_class = target in pool
            results.append({'literals': literals, 'in_class': in_class, 'consistent': len(fit), 'outcome': outcome,
                            'unguarded': unguarded,
                            'audit_correct': sum(proposed[i] == target[i] for i in audit) if proposed else None})
            if outcome == 'WRONG' and len(examples) < 5:
                examples.append({'target': text, 'proposed': pool[proposed]})
    summary = {}
    for in_class in (True, False):
        group = [r for r in results if r['in_class'] == in_class]
        summary['inside_class' if in_class else 'outside_class'] = {
            'tasks': len(group), 'guarded': dict(Counter(r['outcome'] for r in group)),
            'unguarded': dict(Counter(r['unguarded'] for r in group)),
            'by_literals': {k: dict(Counter(r['outcome'] for r in group if r['literals'] == k)) for k in (2, 3, 4, 5)
                            if any(r['literals'] == k for r in group)}}
    outside_wrong = summary['outside_class']['guarded'].get('WRONG', 0)
    print(json.dumps({'schema': 'hswm-rule-search-generalization/v1', 'seed': SEED, 'tasks_per_literal_size': TASKS_PER_SIZE,
                      'split': 'train 24 / gate 8 / audit 32 of all 64 inputs', 'searched_functions': len(pool),
                      'summary': summary, 'wrong_examples': examples,
                      'acceptance': {'A5': 'PASSED' if outside_wrong == 0 else 'FAILED',
                                     'criterion': 'no WRONG proposal on targets outside the searched class'}},
                     ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
