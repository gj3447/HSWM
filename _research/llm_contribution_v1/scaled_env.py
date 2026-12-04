#!/usr/bin/env python3
"""Scaled rule environment for the LLM-contribution study (A11, research module HOW_TO_hswm-llm-contribution).

Why: in the six-variable door world a cheap wide enumeration already reaches ~96% on rules beyond the declared
space (offline.seed10x.result.v1.json), so no LLM contribution can show. Here the space is too large to enumerate.

Environment (per task)
  variables   n in {10, 14}; names SEMANTIC (door-controller vocabulary) or ANON (x1..xn), same rule otherwise
  target      random read-once AND/OR rule with k in {3, 4, 5, 6} literals over the n variables
  inputs      128 distinct sampled inputs: train 48 / gate 16 / audit 64; audit labels are always clean
  noise       each train and gate label flipped with probability p in {0, 0.05}
Arms (all predict the 64 audit inputs with one selected rule, executed in code)
  CODE      enumerate read-once rules by increasing literal count up to a budget B of rules; select the rule with the
            fewest errors on the known (train + gate) labels; ties: fewer literals, then enumeration order
  SHAM      CODE's B rules plus m rules drawn from a uniform prior over the same family (k uniform in 1..6), where m is
            the number of parseable LLM candidates for that task; same selection rule
  LLM_ONLY  the LLM's first parseable candidate, unchecked (requires the model; see `llm`)
  HYBRID    CODE's B rules plus all parseable LLM candidates; same selection rule (requires the model)
Contrasts: K-CODE HYBRID vs CODE, K-PRIOR HYBRID vs SHAM (budget-matched prior), K-HSWM HYBRID vs LLM_ONLY.

Commands
  tasks   --seed S [--per-cell N] --out FILE           write the task file (no model)
  offline --tasks FILE [--budget B ...]               CODE and SHAM(m=8) accuracy per cell (no model)
  llm     --tasks FILE --raw DIR --approval FILE --cap N [--profile a11|a12]   one provider call per task, raw saved, resumable
  score   --tasks FILE --raw DIR --budget B [--profile]  all four arms per task, contrasts and sign tests
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import random
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SEMANTIC = ('power', 'locked', 'pressed', 'manualRelease', 'blueLamp', 'inspectionTag', 'doorClosed', 'alarmActive',
            'keycardValid', 'fireMode', 'maintenanceMode', 'nightMode', 'overrideKey', 'motionDetected')
SIZES = (10, 14)
NAMINGS = ('SEMANTIC', 'ANON')
NOISES = (0.0, 0.05)
LITERALS = (3, 4, 5, 6)
TRAIN, GATE, AUDIT = 48, 16, 64
# Provider profiles. a11 is the preregistered A11 run and stays byte-for-byte the same in behaviour.
# a12 (A12): a larger model, and a prompt whose example table has no '| label' column the model can copy into a rule;
# each rule is written on its own line after 'RULE:' and only such lines are parsed.
PROFILES = {
    'a11': {'endpoint': 'http://127.0.0.1:18801/v1', 'model': 'qwen3-4b-real', 'prompt': 'v1', 'timeout': 60},
    'a12': {'endpoint': 'http://127.0.0.1:18800/v1', 'model': 'qwen3.8-27b', 'prompt': 'v2', 'timeout': 180},
}
ENDPOINT, MODEL = PROFILES['a11']['endpoint'], PROFILES['a11']['model']
MAX_CANDIDATES = 8


# ---------- rules as trees: ('lit', var_index, positive) | ('and'|'or', left, right) ----------

def random_tree(rng: random.Random, variables: list[int], positive_bias: float = 0.7):
    if len(variables) == 1:
        return ('lit', variables[0], rng.random() < positive_bias)
    cut = rng.randint(1, len(variables) - 1)
    return (rng.choice(('and', 'or')), random_tree(rng, variables[:cut], positive_bias), random_tree(rng, variables[cut:], positive_bias))


def literals(tree) -> int:
    return 1 if tree[0] == 'lit' else literals(tree[1]) + literals(tree[2])


def render(tree, names) -> str:
    if tree[0] == 'lit':
        return names[tree[1]] if tree[2] else f'NOT {names[tree[1]]}'
    return f'({render(tree[1], names)} {tree[0].upper()} {render(tree[2], names)})'


def mask(tree, leaf: list[int], full: int) -> int:
    if tree[0] == 'lit':
        return leaf[tree[1]] if tree[2] else full ^ leaf[tree[1]]
    a, b = mask(tree[1], leaf, full), mask(tree[2], leaf, full)
    return a & b if tree[0] == 'and' else a | b


def trees_over(vs: tuple[int, ...]):
    """Every read-once AND/OR tree over exactly these variables (first variable always in the left part)."""
    if len(vs) == 1:
        yield ('lit', vs[0], True)
        yield ('lit', vs[0], False)
        return
    first, rest = vs[0], vs[1:]
    for size in range(0, len(rest)):
        for extra in itertools.combinations(rest, size):
            left = (first, *extra)
            right = tuple(v for v in rest if v not in extra)
            for lt in trees_over(left):
                for rt in trees_over(right):
                    yield ('and', lt, rt)
                    yield ('or', lt, rt)


def enumerate_rules(n: int):
    for k in itertools.count(1):
        if k > n:
            return
        for vs in itertools.combinations(range(n), k):
            yield from trees_over(vs)


# ---------- tasks ----------

def make_tasks(seed: int, per_cell: int) -> dict:
    rng = random.Random(seed)
    tasks = []
    for n in SIZES:
        for naming in NAMINGS:
            for noise in NOISES:
                for k in LITERALS:
                    made = 0
                    while made < per_cell:
                        tree = random_tree(rng, rng.sample(range(n), k))
                        inputs = rng.sample(range(1 << n), TRAIN + GATE + AUDIT)
                        rows = [[(x >> i) & 1 for i in range(n)] for x in inputs]
                        leaf = [sum(1 << j for j, r in enumerate(rows) if r[i]) for i in range(n)]
                        truth = mask(tree, leaf, (1 << len(rows)) - 1)
                        labels = [(truth >> j) & 1 for j in range(len(rows))]
                        train = labels[:TRAIN]
                        if min(sum(train), TRAIN - sum(train)) < 6:
                            continue  # rules almost constant on train carry no signal
                        observed = [l ^ (1 if j < TRAIN + GATE and rng.random() < noise else 0) for j, l in enumerate(labels)]
                        tasks.append({'id': f'{seed}-n{n}-{naming}-p{int(noise * 100)}-k{k}-{made}', 'n': n, 'naming': naming,
                                      'noise': noise, 'literals': k, 'target': json.dumps(tree), 'rows': rows,
                                      'labels': labels, 'observed': observed})
                        made += 1
    return {'schema': 'hswm-llm-contribution-tasks/v1', 'seed': seed, 'per_cell': per_cell, 'split': [TRAIN, GATE, AUDIT], 'tasks': tasks}


def names_of(task) -> list[str]:
    return list(SEMANTIC[:task['n']]) if task['naming'] == 'SEMANTIC' else [f'x{i + 1}' for i in range(task['n'])]


class Scorer:
    def __init__(self, task):
        self.rows, self.n = task['rows'], task['n']
        self.leaf = [sum(1 << j for j, r in enumerate(self.rows) if r[i]) for i in range(self.n)]
        self.full = (1 << len(self.rows)) - 1
        known = TRAIN + GATE
        self.known = (1 << known) - 1
        self.audit = self.full ^ self.known
        self.observed = sum(l << j for j, l in enumerate(task['observed']))
        self.truth = sum(l << j for j, l in enumerate(task['labels']))

    def errors(self, m: int) -> int:
        return bin((m ^ self.observed) & self.known).count('1')

    def audit_correct(self, m: int) -> int:
        return AUDIT - bin((m ^ self.truth) & self.audit).count('1')

    def select(self, trees: list) -> tuple:
        best = None
        for order, t in enumerate(trees):
            key = (self.errors(mask(t, self.leaf, self.full)), literals(t), order)
            if best is None or key < best[0]:
                best = (key, t)
        return best[1]


def code_pool(task, budget: int) -> list:
    return list(itertools.islice(enumerate_rules(task['n']), budget))


def sham_pool(task, m: int, seed: int) -> list:
    rng = random.Random(f'{task["id"]}:{seed}:sham')
    out = []
    for _ in range(m):
        k = rng.randint(1, 6)
        out.append(random_tree(rng, rng.sample(range(task['n']), k)))
    return out


# ---------- LLM candidates ----------

TOKEN = re.compile(r'\s*(\(|\)|&&|\|\||[&|!~]|[A-Za-z_][A-Za-z0-9_]*)')


def parse(text: str, names: list[str]):
    index = {nm: i for i, nm in enumerate(names)}
    pos, toks = 0, []
    text = text.strip().rstrip('.').strip('`')
    while pos < len(text):
        m = TOKEN.match(text, pos)
        if not m:
            return None
        toks.append(m.group(1))
        pos = m.end()
    toks = [{'&&': 'AND', '&': 'AND', '||': 'OR', '|': 'OR', '!': 'NOT', '~': 'NOT'}.get(t, t.upper() if t.upper() in ('AND', 'OR', 'NOT') else t) for t in toks]
    seen = []

    def expr(i):
        node, i = term(i)
        while i < len(toks) and toks[i] == 'OR':
            right, i = term(i + 1)
            node = ('or', node, right)
        return node, i

    def term(i):
        node, i = factor(i)
        while i < len(toks) and toks[i] == 'AND':
            right, i = factor(i + 1)
            node = ('and', node, right)
        return node, i

    def factor(i):
        if i >= len(toks):
            raise ValueError
        if toks[i] == 'NOT':
            node, i = factor(i + 1)
            return negate(node), i
        if toks[i] == '(':
            node, i = expr(i + 1)
            if i >= len(toks) or toks[i] != ')':
                raise ValueError
            return node, i + 1
        if toks[i] in index:
            seen.append(toks[i])
            return ('lit', index[toks[i]], True), i + 1
        raise ValueError

    def negate(t):
        if t[0] == 'lit':
            return ('lit', t[1], not t[2])
        return ('or' if t[0] == 'and' else 'and', negate(t[1]), negate(t[2]))
    try:
        tree, i = expr(0)
    except (ValueError, RecursionError):
        return None
    if i != len(toks) or not toks:
        return None
    return tree  # repeated variables are allowed: the LLM is not restricted to read-once rules


def prompt(task, version: str = 'v1') -> list[dict]:
    if version == 'v2':
        return prompt_v2(task)
    names = names_of(task)
    lines = [' '.join(names) + ' | label']
    for r, l in zip(task['rows'][:TRAIN + GATE], task['observed'][:TRAIN + GATE]):
        lines.append(' '.join(str(v) for v in r) + f' | {l}')
    user = (f'A hidden Boolean rule maps {task["n"]} inputs to a label. Below are {TRAIN + GATE} labeled examples '
            f'(1 = true, 0 = false; a few labels may be wrong).\n\n' + '\n'.join(lines) +
            '\n\nThe rule is short: it uses at most 6 of the variables, each at most once, combined with AND, OR and NOT. '
            'Do not list individual examples; generalize.'
            f'\n\nPropose up to {MAX_CANDIDATES} different candidate rules, most likely first, one per line. '
            'Use only the variable names above, AND, OR, NOT and parentheses. Output only the rules, no numbering or explanation.')
    return [{'role': 'system', 'content': 'You infer hidden Boolean rules from examples.'}, {'role': 'user', 'content': user}]


def prompt_v2(task) -> list[dict]:
    names = names_of(task)
    lines = [f'example {j + 1}: ' + ', '.join(f'{nm}={v}' for nm, v in zip(names, r)) + f' -> {l}'
             for j, (r, l) in enumerate(zip(task['rows'][:TRAIN + GATE], task['observed'][:TRAIN + GATE]))]
    user = (f'A hidden Boolean rule maps {task["n"]} input variables ({", ".join(names)}) to an output. '
            f'Below are {TRAIN + GATE} examples (1 = true, 0 = false); a few outputs may be wrong.\n\n' + '\n'.join(lines) +
            '\n\nThe rule is short: it uses at most 6 of the variables, each at most once, combined with AND, OR and NOT. '
            'Do not list individual examples; generalize.'
            f'\n\nPropose up to {MAX_CANDIDATES} different candidate rules, most likely first. Write each rule on its own line '
            'in the form\nRULE: <expression>\nwhere the expression uses only the variable names above, AND, OR, NOT and parentheses. '
            'Write nothing else on a RULE line.\n\nDo not explain and do not show any analysis or working: '
            'your whole answer is the RULE lines and nothing else, starting with the first RULE line.')
    return [{'role': 'system', 'content': 'You infer hidden Boolean rules from examples. You answer only with RULE lines, never with analysis.'},
            {'role': 'user', 'content': user}]


def candidates(task, content: str, version: str = 'v1') -> list:
    names, out = names_of(task), []
    for line in content.splitlines():
        if version == 'v2':
            m = re.match(r'^\s*\**\s*RULE\s*:\s*\**(.*)$', line)
            if not m:
                continue
            line = m.group(1).strip().strip('*').strip()
        line = re.sub(r'^\s*(\d+[.)]|[-*])\s*', '', line).strip()
        if not line:
            continue
        t = parse(line, names)
        if t is not None:
            out.append(t)
        if len(out) == MAX_CANDIDATES:
            break
    return out


def call(messages, seed: int, endpoint: str = ENDPOINT, model: str = MODEL, timeout: int = 60) -> dict:
    body = json.dumps({'model': model, 'messages': messages, 'temperature': 0.7, 'top_p': 0.8, 'top_k': 20, 'seed': seed,
                       'max_tokens': 512, 'chat_template_kwargs': {'enable_thinking': False}}).encode()
    req = urllib.request.Request(endpoint + '/chat/completions', data=body, headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


# ---------- statistics ----------

def sign_test(diffs: list[int]) -> dict:
    pos, neg = sum(d > 0 for d in diffs), sum(d < 0 for d in diffs)
    n = pos + neg
    p = sum(math.comb(n, i) for i in range(pos, n + 1)) / 2 ** n if n else 1.0
    return {'tasks': len(diffs), 'better': pos, 'worse': neg, 'tied': len(diffs) - n, 'sum_difference': sum(diffs), 'p_one_sided': p}


def cell(t) -> str:
    return f'n{t["n"]}-{t["naming"]}-p{int(t["noise"] * 100)}'


# ---------- commands ----------

def cmd_tasks(a):
    data = make_tasks(a.seed, a.per_cell)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(data) + '\n')
    print(json.dumps({'tasks': len(data['tasks']), 'out': str(a.out)}))


def cmd_offline(a):
    data = json.loads(a.tasks.read_text())
    out = {}
    for t in data['tasks']:
        s = Scorer(t)
        row = out.setdefault(f'{cell(t)}-k{t["literals"]}', {'tasks': 0, 'audit_cases': 0})
        row['tasks'] += 1
        row['audit_cases'] += AUDIT
        for b in a.budget:
            pool = code_pool(t, b)
            row[f'CODE@{b}'] = row.get(f'CODE@{b}', 0) + s.audit_correct(mask(s.select(pool), s.leaf, s.full))
            row[f'SHAM8@{b}'] = row.get(f'SHAM8@{b}', 0) + s.audit_correct(mask(s.select(pool + sham_pool(t, 8, data['seed'])), s.leaf, s.full))
    total = {}
    for r in out.values():
        for k, v in r.items():
            total[k] = total.get(k, 0) + v
    print(json.dumps({'schema': 'hswm-llm-contribution-scaled-offline/v1', 'seed': data['seed'], 'model_calls': 0,
                      'budgets': a.budget, 'total': total, 'cells': out}, indent=1))


def cmd_llm(a):
    approval = json.loads(a.approval.read_text())
    if datetime.fromisoformat(approval['expiresAt'].replace('Z', '+00:00')) <= datetime.now(timezone.utc):
        sys.exit('NOT_READY: approval expired')
    prof = PROFILES[a.profile]
    if approval['endpoint'] != prof['endpoint'] or approval['model'] != prof['model'] or approval.get('profile', 'a11') != a.profile:
        sys.exit('NOT_READY: approval names another endpoint or model')
    data = json.loads(a.tasks.read_text())
    a.raw.mkdir(parents=True, exist_ok=True)
    ledger = a.raw.parent / 'calls.jsonl'
    used = sum(1 for _ in ledger.open()) if ledger.exists() else 0
    for t in data['tasks']:
        path = a.raw / f'{t["id"]}.json'
        if path.exists():
            continue
        if used >= a.cap:
            sys.exit(f'NOT_READY: call cap {a.cap} reached')
        messages = prompt(t, prof['prompt'])
        started = time.time()
        try:
            response = call(messages, data['seed'], prof['endpoint'], prof['model'], prof['timeout'])
            status = 'OK'
        except Exception as e:  # recorded, not retried
            response, status = {'error': repr(e)}, 'ERROR'
        used += 1
        with ledger.open('a') as f:
            f.write(json.dumps({'task': t['id'], 'status': status, 'seconds': round(time.time() - started, 2)}) + '\n')
        path.write_text(json.dumps({'task': t['id'], 'status': status, 'request': messages, 'response': response}) + '\n')
    print(json.dumps({'calls_used_total': used, 'tasks': len(data['tasks'])}))


def cmd_score(a):
    data = json.loads(a.tasks.read_text())
    rows = []
    for t in data['tasks']:
        raw = json.loads((a.raw / f'{t["id"]}.json').read_text())
        content = raw['response']['choices'][0]['message']['content'] if raw['status'] == 'OK' else ''
        llm = candidates(t, content, PROFILES[a.profile]['prompt'])
        s = Scorer(t)
        pool = code_pool(t, a.budget)
        acc = lambda tree: s.audit_correct(mask(tree, s.leaf, s.full))
        code = acc(s.select(pool))
        sham = acc(s.select(pool + sham_pool(t, len(llm), data['seed'])))
        hybrid = acc(s.select(pool + llm))
        majority = int(sum(t['observed'][:TRAIN + GATE]) * 2 >= TRAIN + GATE)
        llm_only = acc(llm[0]) if llm else AUDIT - bin(((s.full if majority else 0) ^ s.truth) & s.audit).count('1')
        picked_llm = s.select(pool + llm) in llm and s.select(pool + llm) not in pool
        rows.append({'id': t['id'], 'cell': cell(t), 'k': t['literals'], 'llm_candidates': len(llm), 'hybrid_picked_llm': picked_llm,
                     'CODE': code, 'SHAM': sham, 'LLM_ONLY': llm_only, 'HYBRID': hybrid})
    contrasts = {name: sign_test([r['HYBRID'] - r[base] for r in rows]) for name, base in
                 (('K-CODE', 'CODE'), ('K-PRIOR', 'SHAM'), ('K-HSWM', 'LLM_ONLY'))}
    cells = {}
    for r in rows:
        c = cells.setdefault(r['cell'], {'tasks': 0, 'CODE': 0, 'SHAM': 0, 'LLM_ONLY': 0, 'HYBRID': 0, 'hybrid_picked_llm': 0})
        c['tasks'] += 1
        for k in ('CODE', 'SHAM', 'LLM_ONLY', 'HYBRID'):
            c[k] += r[k]
        c['hybrid_picked_llm'] += r['hybrid_picked_llm']
    print(json.dumps({'schema': 'hswm-llm-contribution-scaled-score/v1', 'seed': data['seed'], 'budget': a.budget,
                      'parse': {'tasks': len(rows), 'with_candidates': sum(r['llm_candidates'] > 0 for r in rows),
                                'mean_candidates': round(sum(r['llm_candidates'] for r in rows) / len(rows), 2)},
                      'totals': {k: sum(r[k] for r in rows) for k in ('CODE', 'SHAM', 'LLM_ONLY', 'HYBRID')},
                      'contrasts': contrasts, 'cells': cells, 'rows': rows}, indent=1))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('tasks'); p.add_argument('--seed', type=int, required=True); p.add_argument('--per-cell', type=int, default=3); p.add_argument('--out', type=Path, required=True)
    p = sub.add_parser('offline'); p.add_argument('--tasks', type=Path, required=True); p.add_argument('--budget', type=int, nargs='+', default=[256, 4096])
    p = sub.add_parser('llm'); p.add_argument('--tasks', type=Path, required=True); p.add_argument('--raw', type=Path, required=True)
    p.add_argument('--approval', type=Path, required=True); p.add_argument('--cap', type=int, required=True)
    p.add_argument('--profile', choices=sorted(PROFILES), default='a11')
    p = sub.add_parser('score'); p.add_argument('--tasks', type=Path, required=True); p.add_argument('--raw', type=Path, required=True); p.add_argument('--budget', type=int, default=256)
    p.add_argument('--profile', choices=sorted(PROFILES), default='a11')
    a = ap.parse_args()
    {'tasks': cmd_tasks, 'offline': cmd_offline, 'llm': cmd_llm, 'score': cmd_score}[a.cmd](a)


if __name__ == '__main__':
    main()
