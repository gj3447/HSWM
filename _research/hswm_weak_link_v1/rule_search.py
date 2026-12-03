#!/usr/bin/env python3
"""Can a small enumerative search recover the rule the LLM learner missed? (no model call)

For each continual-learning task, enumerate every Boolean rule over the six inputs with at most
three literals, in the shapes
    L,  L1 op L2,  L1 op (L2 op' L3)      (op, op' in {AND, OR}; literals may be negated)
and keep those consistent with the TRAIN split only. Each surviving rule is then scored on the
GATE split (as the harness gate would) and on the AUDIT split (held out). Rules are compared by
their full 64-row truth table, so syntactic variants of one Boolean function count once.

Question: when the learner failed (controller-D15), was the true rule recoverable from the same
24 training cases by search, and would the gate split have singled it out?
"""
from __future__ import annotations

import hashlib
import itertools
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STUDIES = ['continuous-learning-2026-10-15/assisted-experiment', 'continuous-learning-2026-10-18/experiment']
BASE = ROOT.parent / 'HSWM_LIKENESS/.local'
VARS = ('power', 'locked', 'pressed', 'manualRelease', 'blueLamp', 'inspectionTag')
ROWS = [dict(zip(VARS, bits)) for bits in itertools.product((False, True), repeat=len(VARS))]
LITS = [(v, s) for v in VARS for s in (True, False)]


def lit_name(l):
    return l[0] if l[1] else f'NOT {l[0]}'


def candidates():
    """Yield (text, predicate) for every rule shape up to three literals."""
    holds = lambda x, l: x[l[0]] == l[1]
    ops = {'AND': lambda a, b: a and b, 'OR': lambda a, b: a or b}
    for a in LITS:
        yield lit_name(a), (lambda x, a=a: holds(x, a))
    for a, b in itertools.combinations(LITS, 2):
        if a[0] == b[0]:
            continue
        for on, of in ops.items():
            yield f'{lit_name(a)} {on} {lit_name(b)}', (lambda x, a=a, b=b, f=of: f(holds(x, a), holds(x, b)))
    for a in LITS:
        for b, c in itertools.combinations(LITS, 2):
            if len({a[0], b[0], c[0]}) < 3:
                continue
            for on, of in ops.items():
                for inn, inf in ops.items():
                    yield (f'{lit_name(a)} {on} ({lit_name(b)} {inn} {lit_name(c)})',
                           (lambda x, a=a, b=b, c=c, f=of, g=inf: f(holds(x, a), g(holds(x, b), holds(x, c)))))


def main():
    pool = {}
    for text, pred in candidates():
        table = ''.join('1' if pred(r) else '0' for r in ROWS)
        pool.setdefault(table, (text, pred))   # one representative per Boolean function
    out = {'schema': 'hswm-enumerative-rule-search/v1', 'distinct_functions_searched': len(pool), 'tasks': []}
    for study in STUDIES:
        protocol_bytes = (BASE / study / 'protocol.json').read_bytes()
        protocol = json.loads(protocol_bytes)
        for task in protocol['tasks']:
            split = {s: [c for c in protocol['cases'] if c['task'] == task and c['split'] == s] for s in ('train', 'gate', 'audit')}
            truth = ''.join('1' if next(c['expected'] for c in protocol['cases'] if c['task'] == task and c['input'] == r) else '0'
                            for r in ROWS)
            score = lambda pred, cases: sum(pred(c['input']) == c['expected'] for c in cases)
            fit = [(t, txt, p) for t, (txt, p) in pool.items() if score(p, split['train']) == len(split['train'])]
            best_gate = max((score(p, split['gate']) for _, _, p in fit), default=None)
            top = [(t, txt, p) for t, txt, p in fit if score(p, split['gate']) == best_gate]
            out['tasks'].append({
                'study': study, 'protocol_sha256': hashlib.sha256(protocol_bytes).hexdigest(), 'task': task,
                'train_cases': len(split['train']), 'gate_cases': len(split['gate']), 'audit_cases': len(split['audit']),
                'truth_in_search_space': truth in pool, 'truth_rule': pool[truth][0] if truth in pool else None,
                'train_consistent_functions': len(fit), 'truth_among_train_consistent': any(t == truth for t, _, _ in fit),
                'best_gate_score': best_gate, 'functions_at_best_gate_score': len(top),
                'truth_among_best_gate': any(t == truth for t, _, _ in top),
                'audit_scores_of_best_gate': sorted({score(p, split['audit']) for _, _, p in top}),
                'best_gate_rules': [txt for _, txt, _ in top][:6]})
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
