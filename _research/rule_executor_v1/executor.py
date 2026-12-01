#!/usr/bin/env python3
"""Deterministic Boolean rule executor versus the LLM executor on the same stored HSWM rules.

Reads, without writing:
- the 2026-10-15 assisted continual-learning study (cases and the stored `semanticText` of every
  state, from `round-*.json`);
- the LLM predictions of the 2026-12-01 ungated sham re-audit (`results.json`).

For every seed x task x arm it parses the stored rule sentence into a Boolean expression with a
closed grammar (fail closed on anything else), evaluates it on each case, and compares
  - deterministic accuracy against the labels,
  - LLM accuracy against the labels on the same cases,
  - LLM fidelity: agreement between the LLM prediction and the stored rule's own value.
It also enumerates every rule of the form  L1 OR (L2 AND L3)  and  L1 AND (L2 OR L3)  over the six inputs (literals may be
negated) to report which rules fit each task, so "is the stored rule wrong" and "is execution
wrong" are measured separately. No model call.
"""
from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import re
from math import comb
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STUDY = ROOT.parent / 'HSWM_LIKENESS/.local/continuous-learning-2026-10-15/assisted-experiment'
SHAM = ROOT / '.hswm-local/ungated-sham-20261201/results.json'
VARS = ('power', 'locked', 'pressed', 'manualRelease', 'blueLamp', 'inspectionTag')


def parse_rule(text: str):
    """'The door opens [exactly] when <expr>.' -> (python predicate, normal form string)."""
    m = re.fullmatch(r'The door opens (?:exactly )?when (.+)\.', text.strip())
    if not m:
        raise ValueError(f'unparsed rule: {text!r}')
    tokens = re.findall(r'\(|\)|\band\b|\bor\b|\w+ is (?:true|false)', m.group(1))
    if ''.join(tokens).replace(' ', '') != m.group(1).replace(' ', ''):
        raise ValueError(f'unparsed tokens in rule: {text!r}')
    pos = 0

    def atom():
        nonlocal pos
        tok = tokens[pos]
        pos += 1
        if tok == '(':
            node = disj()
            assert tokens[pos] == ')', text
            pos += 1
            return node
        var, value = tok.split(' is ')
        if var not in VARS:
            raise ValueError(f'unknown variable {var!r}')
        return ('lit', var, value == 'true')

    def conj():
        nonlocal pos
        node = atom()
        while pos < len(tokens) and tokens[pos] == 'and':
            pos += 1
            node = ('and', node, atom())
        return node

    def disj():
        nonlocal pos
        node = conj()
        while pos < len(tokens) and tokens[pos] == 'or':
            pos += 1
            node = ('or', node, conj())
        return node

    tree = disj()
    if pos != len(tokens):
        raise ValueError(f'trailing tokens in rule: {text!r}')

    def ev(node, x):
        if node[0] == 'lit':
            return x[node[1]] == node[2]
        a, b = ev(node[1], x), ev(node[2], x)
        return (a and b) if node[0] == 'and' else (a or b)

    def show(node):
        if node[0] == 'lit':
            return node[1] if node[2] else f'NOT {node[1]}'
        return f'({show(node[1])} {node[0].upper()} {show(node[2])})'

    return (lambda x: ev(tree, x)), show(tree)


def truth_signature(pred) -> str:
    rows = [dict(zip(VARS, bits)) for bits in itertools.product((False, True), repeat=len(VARS))]
    return ''.join('1' if pred(r) else '0' for r in rows)


def exact_mcnemar(b: int, c: int) -> float:
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    return min(1.0, 2 * sum(comb(n, i) for i in range(k + 1)) / 2 ** n)


def fitting_rules(cases):
    lits = [(v, s) for v in VARS for s in (True, False)]
    name = lambda l: l[0] if l[1] else f'NOT {l[0]}'
    hits = []
    holds = lambda x, l: x['input'][l[0]] == l[1]
    for a in lits:
        for b, c in itertools.combinations(lits, 2):
            if len({a[0], b[0], c[0]}) < 3:
                continue
            if all((holds(x, a) or (holds(x, b) and holds(x, c))) == x['expected'] for x in cases):
                hits.append(f'{name(a)} OR ({name(b)} AND {name(c)})')
            if all((holds(x, a) and (holds(x, b) or holds(x, c))) == x['expected'] for x in cases):
                hits.append(f'{name(a)} AND ({name(b)} OR {name(c)})')
    return hits


def gate_replay(study: Path, protocol: dict) -> list[dict]:
    """Re-score each round's parent and candidate rule deterministically on that round's task splits."""
    out = []
    for rnd in sorted(study.glob('seed-*/round-*.json')):
        data = json.loads(rnd.read_text())
        row = {'run': f'{rnd.parent.name}/{rnd.stem}', 'task': data['task'], 'gate': data['gate']['decision']}
        for who in ('parent', 'candidate'):
            pred, normal = parse_rule(data[who]['semantic']['semanticText'])
            row[who] = normal
            for split in ('train', 'gate', 'audit'):
                cs = [c for c in protocol['cases'] if c['task'] == data['task'] and c['split'] == split]
                row[f'{who}_{split}'] = f"{sum(pred(c['input']) == c['expected'] for c in cs)}/{len(cs)}"
        out.append(row)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--study', type=Path, default=STUDY)
    ap.add_argument('--sham', type=Path, default=SHAM)
    args = ap.parse_args()
    protocol = json.loads((args.study / 'protocol.json').read_text())
    sham = json.loads(args.sham.read_text())
    cases = {c['uid']: c for c in protocol['cases']}

    task_truth = {}
    for task in protocol['tasks']:
        all_cases = [c for c in protocol['cases'] if c['task'] == task]
        task_truth[task] = {'cases': len(all_cases), 'fitting_rules_three_literals': fitting_rules(all_cases)}

    rows = []
    for r in sham['results']:
        seed, task, arm, state = r['seed'], r['task'], r['arm'], r['state']
        texts = {}
        for rnd in sorted(args.study.glob(f'seed-{seed}/round-*.json')):
            data = json.loads(rnd.read_text())
            for root_key, state_key in (('candidateRoot', 'candidate'), ('controlRoot', 'control'),
                                        ('effectiveRoot', 'effectiveState')):
                st = data.get(state_key) or {}
                if data.get(root_key) and st.get('semantic'):
                    texts[data[root_key]] = (st['semantic']['semanticText'], st.get('canonicalSha256'))
        text, digest = texts[state]
        if digest != r['canonicalSha256']:
            raise SystemExit(f'seed {seed} {state}: round digest {digest} != re-audit digest {r["canonicalSha256"]}')
        pred, normal = parse_rule(text)
        det_ok = llm_ok = fidelity = b = c = 0
        n = 0
        for row in r['assessment']['rows']:
            case = cases[row['uid']]
            rule_value = pred(case['input'])
            d = rule_value == case['expected']
            l = row['prediction'] is not None and row['prediction'] == case['expected']
            det_ok += d
            llm_ok += l
            fidelity += row['prediction'] == rule_value
            b += d and not l
            c += l and not d
            n += 1
        rows.append({'seed': seed, 'task': task, 'arm': arm, 'state': state, 'rule': normal,
                     'rule_truth_table_sha256': hashlib.sha256(truth_signature(pred).encode()).hexdigest()[:16],
                     'cases': n, 'deterministic_correct': det_ok, 'llm_correct': llm_ok,
                     'llm_follows_rule': fidelity, 'det_only_correct': b, 'llm_only_correct': c,
                     'exact_mcnemar_p': round(exact_mcnemar(b, c), 6)})

    total = lambda key: sum(x[key] for x in rows)
    out = {'schema': 'hswm-rule-executor-comparison/v1',
           'inputs': {'study_protocol_sha256': hashlib.sha256((args.study / 'protocol.json').read_bytes()).hexdigest(),
                      'sham_results_sha256': hashlib.sha256(args.sham.read_bytes()).hexdigest()},
           'task_truth': task_truth, 'rows': rows,
           'totals': {'case_predictions': total('cases'), 'deterministic_correct': total('deterministic_correct'),
                      'llm_correct': total('llm_correct'), 'llm_follows_rule': total('llm_follows_rule'),
                      'det_only_correct': total('det_only_correct'), 'llm_only_correct': total('llm_only_correct'),
                      'exact_mcnemar_p_pooled_not_independent': float('%.3g' % exact_mcnemar(total('det_only_correct'),
                                                                                           total('llm_only_correct')))},
           'gate_replay': gate_replay(args.study, protocol)}
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
