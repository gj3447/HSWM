#!/usr/bin/env python3
"""Boolean-algebra normal form versus string identity for the continual-learning gate.

Every HSWM_LIKENESS continual-learning harness computes
    semanticChanged = candidate.semanticText !== parent.semanticText
and the gate rejects a candidate with NO_SEMANTIC_CHANGE only when that is false. This script
re-reads every recorded round (read only, no model call) and asks the algebraic question
instead: is the candidate the same element of the Boolean algebra of functions
{0,1}^6 -> {0,1} as its parent, task by task?

Two stored formats are parsed with one closed grammar (fail closed on anything else):
  - sentence:  'The door opens [exactly] when <expr>.'  with  'x is true|false', and, or, ( )
  - program:   {"schema":"hswm-controller-program/v1","default":<expr>,"rules":[{"controller","expression"}]}
               with  x, NOT, AND, OR, ( ) ; a controller without a rule uses the default.
The normal form of a rule on a task is its full truth table over the six inputs (64 rows),
which is canonical: two expressions are equal in the Boolean algebra iff the tables are equal.

For each gate comparison (a seen task evaluated before/after with model predictions) the
script also reports whether the comparison was algebraically determined (identical tables
on that task), i.e. whether a deterministic executor would make it a no-op, and how many
model calls the recorded gate spent on it (8 cases per call, as in the harness).
"""
from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STUDIES = ['continuous-learning-2026-10-15/experiment', 'continuous-learning-2026-10-15/assisted-experiment',
           'continuous-learning-2026-10-18/experiment']
BASE = ROOT.parent / 'HSWM_LIKENESS/.local'
VARS = ('power', 'locked', 'pressed', 'manualRelease', 'blueLamp', 'inspectionTag')
ROWS = [dict(zip(VARS, bits)) for bits in itertools.product((False, True), repeat=len(VARS))]
CHUNK = 8


def parse_expr(text: str):
    tokens = re.findall(r'\(|\)|\b(?:AND|and|OR|or|NOT|not)\b|\w+ is (?:true|false)|\w+', text)
    if re.sub(r'\s+', '', ''.join(tokens)) != re.sub(r'\s+', '', text):
        raise ValueError(f'unparsed characters in {text!r}')
    pos = 0

    def peek():
        return tokens[pos].upper() if pos < len(tokens) else None

    def atom():
        nonlocal pos
        tok = tokens[pos]
        pos += 1
        if tok.upper() == 'NOT':
            inner = atom()
            return lambda x: not inner(x)
        if tok == '(':
            node = disj()
            if tokens[pos] != ')':
                raise ValueError(f'unbalanced {text!r}')
            pos += 1
            return node
        if ' is ' in tok:
            var, value = tok.split(' is ')
        else:
            var, value = tok, 'true'
        if var not in VARS:
            raise ValueError(f'unknown variable {var!r} in {text!r}')
        want = value == 'true'
        return lambda x: x[var] == want

    def conj():
        nonlocal pos
        node = atom()
        while peek() == 'AND':
            pos += 1
            left, right = node, atom()
            node = lambda x, l=left, r=right: l(x) and r(x)
        return node

    def disj():
        nonlocal pos
        node = conj()
        while peek() == 'OR':
            pos += 1
            left, right = node, conj()
            node = lambda x, l=left, r=right: l(x) or r(x)
        return node

    node = disj()
    if pos != len(tokens):
        raise ValueError(f'trailing tokens in {text!r}')
    return node


def rule_for(text: str, task: str):
    """Return (predicate, form) of the stored rule as it applies to one task."""
    stripped = text.strip()
    if stripped.startswith('{'):
        program = json.loads(stripped)
        if program.get('schema') != 'hswm-controller-program/v1':
            raise ValueError('unknown program schema')
        rules = {r['controller']: r['expression'] for r in program['rules']}
        if len(rules) != len(program['rules']):
            raise ValueError('duplicate controller rule')
        return parse_expr(rules.get(task, program['default'])), 'PROGRAM'
    m = re.fullmatch(r'The door opens (?:exactly )?when (.+)\.', stripped)
    if not m:
        raise ValueError(f'unparsed sentence {text!r}')
    return parse_expr(m.group(1)), 'SENTENCE'


def table(pred) -> str:
    return ''.join('1' if pred(r) else '0' for r in ROWS)


def short(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--base', type=Path, default=BASE)
    args = ap.parse_args()
    rounds, inputs = [], {}
    for study in STUDIES:
        root = args.base / study
        protocol_bytes = (root / 'protocol.json').read_bytes()
        protocol = json.loads(protocol_bytes)
        inputs[study] = hashlib.sha256(protocol_bytes).hexdigest()
        truth = {}
        for task in protocol['tasks']:
            cases = [c for c in protocol['cases'] if c['task'] == task]
            truth[task] = ''.join('1' if next(c['expected'] for c in cases if c['input'] == r) else '0' for r in ROWS) \
                if len(cases) == len(ROWS) else None
        for path in sorted(root.glob('seed-*/round-*.json')):
            data = path.read_bytes()
            r = json.loads(data)
            row = {'study': study, 'round': f'{path.parent.name}/{path.stem}', 'record_sha256': hashlib.sha256(data).hexdigest(),
                   'task': r['task'], 'recorded_semantic_changed': r['semanticChanged'], 'gate': r['gate']['decision'],
                   'gate_reasons': r['gate']['reasons']}
            if not r.get('candidate'):
                row['status'] = 'NO_CANDIDATE'
                rounds.append(row)
                continue
            parent_text = r['parent']['semantic']['semanticText']
            cand_text = r['candidate']['semantic']['semanticText']
            row['string_changed'] = parent_text != cand_text
            per_task = {}
            for task in protocol['tasks']:
                pp, form = rule_for(parent_text, task)
                cp, _ = rule_for(cand_text, task)
                tp, tc = table(pp), table(cp)
                per_task[task] = {'parent_table': short(tp), 'candidate_table': short(tc), 'equal': tp == tc, 'form': form,
                                  'parent_correct': sum(a == b for a, b in zip(tp, truth[task])) if truth[task] else None,
                                  'candidate_correct': sum(a == b for a, b in zip(tc, truth[task])) if truth[task] else None}
            row['per_task'] = per_task
            row['algebra_changed_on_current_task'] = not per_task[r['task']]['equal']
            row['algebra_changed_anywhere'] = not all(v['equal'] for v in per_task.values())
            comparisons = []
            for ev in r.get('evidence') or []:
                calls = sum(math.ceil(len(ev[arm]['assessment']['rows']) / CHUNK) for arm in ('before', 'after') if ev.get(arm))
                comparisons.append({'task': ev['task'], 'model_calls': calls,
                                    'algebraically_determined': per_task[ev['task']]['equal']})
            row['gate_comparisons'] = comparisons
            row['status'] = 'COMPARED'
            rounds.append(row)
    compared = [r for r in rounds if r['status'] == 'COMPARED']
    comps = [c for r in compared for c in r['gate_comparisons']]
    out = {'schema': 'hswm-semantic-change-normal-form/v1', 'protocol_sha256': inputs,
           'rows_per_table': len(ROWS), 'variables': VARS,
           'totals': {'rounds': len(rounds), 'rounds_with_candidate': len(compared),
                      'string_changed': sum(r['string_changed'] for r in compared),
                      'algebra_changed_anywhere': sum(r['algebra_changed_anywhere'] for r in compared),
                      'string_changed_but_algebra_equal': sum(r['string_changed'] and not r['algebra_changed_anywhere'] for r in compared),
                      'gate_comparisons': len(comps),
                      'gate_comparisons_algebraically_determined': sum(c['algebraically_determined'] for c in comps),
                      'gate_model_calls': sum(c['model_calls'] for c in comps),
                      'gate_model_calls_on_determined_comparisons': sum(c['model_calls'] for c in comps if c['algebraically_determined'])},
           'rounds': rounds}
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
