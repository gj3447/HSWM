#!/usr/bin/env python3
"""LLM contribution study (A11), offline part: tasks beyond the declared search space and the non-LLM arms.

Question: does an LLM inside HSWM (search first, LLM proposes only when search cannot decide, every proposal
checked against all known labels and executed in code) predict unseen cases better than
  (a) the same LLM alone,
  (b) code alone (declared-space search with active queries, R10), and
  (c) a uniform prior over the wider class (a random hypothesis consistent with the same labels)?
(b) and (c) need no model and are computed here; the LLM arms need an owner approval and run in run.mjs.

Method follows the hypothesis-search literature (Wang et al. 2023 'Hypothesis Search'; Parab et al. 2025):
the LLM proposes hypotheses, a symbolic interpreter checks them, and the comparison is against direct LLM
prediction and against search with an uninformed prior ('LLM priors for ERM over programs', 2025).

Tasks: six Boolean inputs (the door-controller variables), all 64 inputs, split train 24 / gate 8 / audit 32.
Targets are random read-once AND/OR rules (generator of rule_search_generalization.py):
  INSIDE   2-4 literals, inside the declared space
  BEYOND   5-6 literals, outside it (where search abstains and the LLM could contribute)
Arms computed here, all scored on the 32 audit inputs:
  CODE        R10: declared space (read-once, <=4 literals) consistent with train, up to 8 balanced label queries,
              propose only a single survivor that is also right on the gate; otherwise predict the train majority.
  SHAM        uniform prior: one read-once (<=6 literals) table drawn uniformly from those consistent with
              train + gate + CODE's queried labels (same information the hybrid LLM gets).
  VS_MAJORITY reference: per audit input, the majority vote of all those consistent tables (Bayes under the
              uniform prior; not an arm a learner could beat by luck alone, reported as a ceiling reference).
No model call. Usage: offline_arms.py --seed N [--tasks-per-size K]
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import random
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('mg', HERE.parent / 'hswm_failure_causes_v1' / 'a5_margin_guard.py')
mg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mg)
gen, ROWS, VARS, FULL, mask = mg.gen, mg.ROWS, mg.VARS, mg.FULL, mg.mask
QUERIES = 8
SIZES = {'INSIDE': (2, 3, 4), 'BEYOND': (5, 6)}


def bits(m: int, idx) -> list[int]:
    return [(m >> i) & 1 for i in idx]


def active_search(space: list[int], target: int, known: int) -> tuple[list[int], int]:
    asked = 0
    for _ in range(QUERIES):
        if len(space) <= 1:
            break
        best, balance = None, 0
        for i in range(64):
            bit = 1 << i
            if (known | asked) & bit:
                continue
            ones = sum(1 for t in space if t & bit)
            score = min(ones, len(space) - ones)
            if score > balance:
                best, balance = bit, score
        if best is None:
            break
        asked |= best
        space = [t for t in space if (t & best) == (target & best)]
    return space, asked


def make_tasks(seed: int, per_size: int) -> list[dict]:
    rng = random.Random(seed)
    tasks = []
    for group, sizes in SIZES.items():
        for literals in sizes:
            made = 0
            while made < per_size:
                pred, text = gen.random_rule(rng, literals)
                target = mask(pred)
                if target in (0, FULL):
                    continue
                order = list(range(64))
                rng.shuffle(order)
                tasks.append({'id': f'{seed}-{group}-{literals}-{made}', 'group': group, 'literals': literals, 'rule': text,
                              'target': target, 'train': order[:24], 'gate': order[24:32], 'audit': order[32:]})
                made += 1
    return tasks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', type=int, required=True)
    ap.add_argument('--tasks-per-size', type=int, default=10)
    ap.add_argument('--tasks-out', type=Path, help='write the task file the LLM arms read')
    a = ap.parse_args()
    declared, wide = sorted(mg.read_once(4)), sorted(mg.read_once(6))
    rng = random.Random(a.seed * 1009 + 7)
    rows, task_file = [], []
    for t in make_tasks(a.seed, a.tasks_per_size):
        target, audit = t['target'], t['audit']
        train = sum(1 << i for i in t['train'])
        gate = sum(1 << i for i in t['gate'])
        space, asked = active_search([s for s in declared if not (s ^ target) & train], target, train | gate)
        single = space[0] if len(space) == 1 and not (space[0] ^ target) & gate else None
        majority = int(sum(bits(target, t['train'])) * 2 >= 24)
        code_pred = bits(single, audit) if single is not None else [majority] * 32
        known = train | gate | asked
        consistent = [s for s in wide if not (s ^ target) & known]
        sham_pred = bits(rng.choice(consistent), audit)
        votes = [sum((s >> i) & 1 for s in consistent) for i in audit]
        vs_pred = [int(v * 2 >= len(consistent)) for v in votes]
        truth = bits(target, audit)
        score = lambda p: sum(x == y for x, y in zip(p, truth))
        rows.append({'id': t['id'], 'group': t['group'], 'literals': t['literals'],
                     'code_outcome': 'PROPOSE' if single is not None else 'ABSTAIN', 'queried': bin(asked).count('1'),
                     'consistent_wide': len(consistent), 'CODE': score(code_pred), 'SHAM': score(sham_pred),
                     'VS_MAJORITY': score(vs_pred)})
        task_file.append({**{k: t[k] for k in ('id', 'group', 'literals', 'train', 'gate', 'audit')},
                          'labels': bits(target, range(64)), 'queried': [i for i in range(64) if (asked >> i) & 1],
                          'code_single': None if single is None else bits(single, range(64)), 'code_audit_correct': score(code_pred)})
    if a.tasks_out:
        a.tasks_out.parent.mkdir(parents=True, exist_ok=True)
        a.tasks_out.write_text(json.dumps({'seed': a.seed, 'variables': VARS, 'tasks': task_file}) + '\n')
    summary = {}
    for group in SIZES:
        g = [r for r in rows if r['group'] == group]
        summary[group] = {'tasks': len(g), 'audit_cases': 32 * len(g), 'code_abstain': sum(r['code_outcome'] == 'ABSTAIN' for r in g),
                          **{arm: sum(r[arm] for r in g) for arm in ('CODE', 'SHAM', 'VS_MAJORITY')},
                          'mean_consistent_wide': round(sum(r['consistent_wide'] for r in g) / len(g), 1)}
    print(json.dumps({'schema': 'hswm-llm-contribution-offline/v1', 'seed': a.seed, 'model_calls': 0,
                      'declared_space': len(declared), 'wide_space': len(wide), 'summary': summary,
                      'outcomes': dict(Counter((r['group'], r['code_outcome']) for r in rows).items()).__repr__(),
                      'rows': rows}, indent=1))


if __name__ == '__main__':
    main()
