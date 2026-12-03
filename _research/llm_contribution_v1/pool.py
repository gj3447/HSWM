#!/usr/bin/env python3
"""A11 pooled analysis per protocol.v1.json, plus a labelled exploratory diagnostic.

Primary: per task d = HYBRID - baseline at budget 256, pooled over all seeds; one-sided exact sign test;
pass = p < 0.05 and sum(d) > 0 in every seed. Secondaries as preregistered.
Exploratory (not preregistered): why HYBRID never selects an LLM candidate — compares the best LLM candidate's
known-label errors and audit accuracy with CODE's pick. No model call; reads the saved raw responses.
Usage: pool.py --local DIR --seeds 201 202 203 > result.v1.json
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import scaled_env as se

ARMS = ('CODE', 'SHAM', 'LLM_ONLY', 'HYBRID')


def tolerant(content: str) -> str:
    """Exploratory only: drop a copied '| label' column and any trailing label digit."""
    return '\n'.join(re.sub(r'\s*\|\s*(label|[01])?\s*$', '', line) for line in content.splitlines())


def score_rows(tasks: Path, raw: Path, budget: int, clean=lambda c: c) -> list[dict]:
    data = json.loads(tasks.read_text())
    rows = []
    for t in data['tasks']:
        r = json.loads((raw / f'{t["id"]}.json').read_text())
        content = r['response']['choices'][0]['message']['content'] if r['status'] == 'OK' else ''
        llm = se.candidates(t, clean(content))
        s = se.Scorer(t)
        pool = se.code_pool(t, budget)
        acc = lambda tree: s.audit_correct(se.mask(tree, s.leaf, s.full))
        err = lambda tree: s.errors(se.mask(tree, s.leaf, s.full))
        code_pick = s.select(pool)
        hybrid_pick = s.select(pool + llm)
        majority = int(sum(t['observed'][:se.TRAIN + se.GATE]) * 2 >= se.TRAIN + se.GATE)
        llm_only = acc(llm[0]) if llm else se.AUDIT - bin(((s.full if majority else 0) ^ s.truth) & s.audit).count('1')
        best_llm = min(llm, key=lambda x: (err(x), se.literals(x))) if llm else None
        rows.append({'seed': data['seed'], 'id': t['id'], 'cell': se.cell(t), 'naming': t['naming'], 'k': t['literals'],
                     'llm_candidates': len(llm), 'hybrid_picked_llm': hybrid_pick in llm and hybrid_pick not in pool,
                     'CODE': acc(code_pick), 'SHAM': acc(s.select(pool + se.sham_pool(t, len(llm), data['seed']))),
                     'LLM_ONLY': llm_only, 'HYBRID': acc(hybrid_pick),
                     'code_known_errors': err(code_pick),
                     'best_llm_known_errors': None if best_llm is None else err(best_llm),
                     'best_llm_audit': None if best_llm is None else acc(best_llm),
                     'llm_any_audit_better_than_code': any(acc(x) > acc(code_pick) for x in llm)})
    return rows


def contrasts(rows, seeds):
    out = {}
    for name, base in (('K-CODE', 'CODE'), ('K-PRIOR', 'SHAM'), ('K-HSWM', 'LLM_ONLY')):
        pooled = se.sign_test([r['HYBRID'] - r[base] for r in rows])
        per_seed = {s: sum(r['HYBRID'] - r[base] for r in rows if r['seed'] == s) for s in seeds}
        passed = pooled['p_one_sided'] < 0.05 and all(v > 0 for v in per_seed.values())
        out[name] = {**pooled, 'sum_difference_per_seed': per_seed, 'pass': passed}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--local', type=Path, required=True)
    ap.add_argument('--seeds', type=int, nargs='+', required=True)
    a = ap.parse_args()
    rows = [r for s in a.seeds for r in score_rows(a.local / f'tasks.seed{s}.json', a.local / f'raw-seed{s}', 256)]
    wide = {(r['seed'], r['id']): r['CODE'] for s in a.seeds
            for r in score_rows(a.local / f'tasks.seed{s}.json', a.local / f'raw-seed{s}', 4096)}
    k = contrasts(rows, a.seeds)
    cl2 = 'SUPPORTED' if k['K-CODE']['pass'] and k['K-PRIOR']['pass'] else (
        'REFUTED_IN_ENVIRONMENT' if not k['K-CODE']['pass'] and not k['K-PRIOR']['pass'] else 'INCONCLUSIVE')
    cl1 = ('SUPPORTED' if k['K-HSWM']['pass'] and k['K-PRIOR']['pass'] else
           'GAIN_FROM_CODE_NOT_LLM' if k['K-HSWM']['pass'] else 'REFUTED_IN_ENVIRONMENT')
    naming = {}
    for n in ('SEMANTIC', 'ANON'):
        g = [r for r in rows if r['naming'] == n]
        naming[n] = {'tasks': len(g), 'HYBRID_minus_SHAM': sum(r['HYBRID'] - r['SHAM'] for r in g),
                     'LLM_ONLY': sum(r['LLM_ONLY'] for r in g), 'with_candidates': sum(r['llm_candidates'] > 0 for r in g)}
    with_c = [r for r in rows if r['best_llm_known_errors'] is not None]
    trows = [r for s in a.seeds for r in score_rows(a.local / f'tasks.seed{s}.json', a.local / f'raw-seed{s}', 256, tolerant)]
    sensitivity = {'parser': "strip a copied '| label' suffix before parsing", 'tasks_with_candidates': sum(r['llm_candidates'] > 0 for r in trows),
                   'totals': {arm: sum(r[arm] for r in trows) for arm in ARMS}, 'hybrid_picked_llm': sum(r['hybrid_picked_llm'] for r in trows),
                   'contrasts': contrasts(trows, a.seeds)}
    print(json.dumps({
        'schema': 'hswm-llm-contribution-result/v1', 'acceptance': 'A11', 'protocol': 'protocol.v1.json',
        'seeds': a.seeds, 'tasks': len(rows), 'audit_cases': len(rows) * se.AUDIT,
        'model_calls': {'main': len(rows), 'pilot_excluded': 16, 'approval_cap': 1000},
        'totals_budget_256': {arm: sum(r[arm] for r in rows) for arm in ARMS},
        'contrasts': k,
        'claims': {'CL1': cl1, 'CL2': cl2},
        'secondary': {
            'HYBRID@256_vs_CODE@4096': se.sign_test([r['HYBRID'] - wide[(r['seed'], r['id'])] for r in rows]) |
                                      {'CODE@4096_total': sum(wide.values())},
            'naming': naming,
            'hybrid_picked_llm': sum(r['hybrid_picked_llm'] for r in rows),
            'parse': {'tasks_with_candidates': len(with_c), 'mean_candidates': round(sum(r['llm_candidates'] for r in rows) / len(rows), 2)},
        },
        'exploratory_not_preregistered': {
            'tasks_with_candidates': len(with_c),
            'best_llm_fewer_known_errors_than_code': sum(r['best_llm_known_errors'] < r['code_known_errors'] for r in with_c),
            'best_llm_equal_known_errors': sum(r['best_llm_known_errors'] == r['code_known_errors'] for r in with_c),
            'best_llm_more_known_errors': sum(r['best_llm_known_errors'] > r['code_known_errors'] for r in with_c),
            'mean_code_known_errors': round(sum(r['code_known_errors'] for r in with_c) / len(with_c), 2),
            'mean_best_llm_known_errors': round(sum(r['best_llm_known_errors'] for r in with_c) / len(with_c), 2),
            'tasks_where_some_llm_candidate_beats_code_on_audit': sum(r['llm_any_audit_better_than_code'] for r in rows),
            'tolerant_parser_sensitivity': sensitivity,
        },
        'rows': rows}, indent=1))


if __name__ == '__main__':
    main()
