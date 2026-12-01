#!/usr/bin/env python3
"""Numeric (logprob) versus string uncertainty on the preregistered SciFact probe.

  select   print the 120 selected units (no model call)
  run OUT  send the two arms for every unit to the loopback model; raw request and
           response bytes are written under OUT (append-only, never overwritten)
  analyze OUT  recompute every metric from the raw responses and print results JSON

The protocol is protocol.v1.json (committed before any request). Stdlib only.
"""
from __future__ import annotations

import hashlib
import json
import math
import random
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
PROTOCOL_FILE = HERE / next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--protocol=')), 'protocol.v1.json')
PROTOCOL = json.loads(PROTOCOL_FILE.read_bytes())
V2 = PROTOCOL['contract'].endswith('/v2')
TOP_K = 20 if V2 else 3
DATA = ROOT / '.hswm-local/judgment-scifact-v1'
LABELS = ('SUPPORT', 'CONTRADICT', 'NOT_ENOUGH_INFO')
LETTERS = {'A': 'SUPPORT', 'B': 'CONTRADICT', 'C': 'NOT_ENOUGH_INFO'}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_data():
    lock = json.loads((DATA / 'source-lock.json').read_bytes())
    for f in lock['files']:
        if f['path'] in ('claims_train.jsonl', 'corpus.jsonl') and digest((DATA / f['path']).read_bytes()) != f['sha256']:
            raise SystemExit(f"{f['path']}: bytes differ from source-lock.json")


def select() -> list[dict]:
    check_data()
    corpus = {}
    for line in (DATA / 'corpus.jsonl').read_text().splitlines():
        d = json.loads(line)
        corpus[d['doc_id']] = d
    pools = {label: [] for label in LABELS}
    for line in (DATA / 'claims_train.jsonl').read_text().splitlines():
        c = json.loads(line)
        if not c.get('cited_doc_ids'):
            continue
        doc = c['cited_doc_ids'][0]
        if doc not in corpus:
            continue
        if not c['evidence']:
            label = 'NOT_ENOUGH_INFO'
        elif str(doc) in c['evidence']:
            label = c['evidence'][str(doc)][0]['label']
        else:
            continue
        pools[label].append({'claim_id': c['id'], 'claim': c['claim'], 'doc_id': doc,
                             'title': corpus[doc]['title'], 'abstract': ' '.join(corpus[doc]['abstract']), 'gold': label})
    units = []
    for label in LABELS:
        ranked = sorted(pools[label], key=lambda u: digest(f"hswm-numeric-uncertainty-v1:{u['claim_id']}".encode()))
        if len(ranked) < 40:
            raise SystemExit(f'{label}: only {len(ranked)} eligible units')
        units += ranked[:40]
    return units


def passage(u: dict) -> str:
    return f"Claim: {u['claim']}\n\nAbstract title: {u['title']}\nAbstract: {u['abstract']}"


def request(u: dict, arm: str) -> dict:
    g = PROTOCOL['generation']
    base = {'model': PROTOCOL['model']['served_name'], 'temperature': g['temperature'], 'seed': g['seed'],
            'chat_template_kwargs': {'enable_thinking': g['enable_thinking']}}
    task = ('Decide whether the abstract SUPPORTS the claim, CONTRADICTS it, or gives NOT_ENOUGH_INFO to decide.\n\n'
            + passage(u))
    if arm == 'STRING':
        content = (task + '\n\nReturn only a JSON object with exactly two keys: "prediction" (one of SUPPORT, '
                   'CONTRADICT, NOT_ENOUGH_INFO) and "uncertainty" (a string).')
        return {**base, 'max_tokens': 160, 'messages': [{'role': 'user', 'content': content}]}
    content = task + '\n\nAnswer with one letter only: A = SUPPORT, B = CONTRADICT, C = NOT_ENOUGH_INFO.'
    ids = PROTOCOL['model']['answer_token_ids']
    return {**base, 'max_tokens': 1, 'logprobs': True, 'top_logprobs': TOP_K,
            'allowed_token_ids': [ids['A'], ids['B'], ids['C']], 'messages': [{'role': 'user', 'content': content}]}


def run(out: Path):
    units = select()
    out.mkdir(parents=True, exist_ok=True)
    (out / 'protocol.sha256').write_text(digest(PROTOCOL_FILE.read_bytes()) + '\n')
    endpoint = PROTOCOL['model']['endpoint'] + '/chat/completions'
    timeout = PROTOCOL['budget']['timeout_seconds_per_request']
    sent = 0
    for u in units:
        for arm in ('STRING', 'LOGPROB'):
            name = f"{u['claim_id']}-{arm}"
            req_path, resp_path = out / f'{name}.request.json', out / f'{name}.response.json'
            if resp_path.exists():
                continue
            if sent >= PROTOCOL['budget']['max_requests']:
                raise SystemExit('request budget exhausted')
            body = json.dumps(request(u, arm), ensure_ascii=False).encode()
            if req_path.exists() and req_path.read_bytes() != body:
                raise SystemExit(f'{name}: request bytes changed since the first attempt')
            req_path.write_bytes(body)
            started = time.time()
            try:
                with urllib.request.urlopen(urllib.request.Request(endpoint, body, {'Content-Type': 'application/json'}),
                                            timeout=timeout) as r:
                    raw, status = r.read(), r.status
            except Exception as e:  # recorded, never retried silently
                raw, status = json.dumps({'transport_error': str(e)[:500]}).encode(), 0
            sent += 1
            resp_path.write_bytes(raw)
            (out / f'{name}.meta.json').write_text(json.dumps({'status': status, 'seconds': round(time.time() - started, 3),
                                                               'request_sha256': digest(body), 'response_sha256': digest(raw)}))
    print(json.dumps({'status': 'RUN_COMPLETE', 'units': len(units), 'sent_this_invocation': sent}))


NUMBER = re.compile(r'(\d+(?:\.\d+)?)\s*(%?)')
LEVELS = [(r'very low|minimal|none', 0.1), (r'very high|extreme|cannot', 0.9), (r'\blow\b', 0.25),
          (r'moderate|medium|\bsome\b', 0.5), (r'high|significant|considerable', 0.75)]


def string_score(text: str) -> tuple[float, str]:
    t = text.lower()
    for m in NUMBER.finditer(t):
        v = float(m.group(1)) / (100 if m.group(2) == '%' else 1)
        if 0 <= v <= 1:
            confidence = bool(re.search(r'confiden|certain|sure|likely', t)) and 'uncertain' not in t
            return (1 - v if confidence else v), 'NUMBER'
    for pattern, value in LEVELS:
        if re.search(pattern, t):
            return value, 'KEYWORD'
    return 0.5, 'UNMAPPED'


def auroc(scores: list[float], errors: list[int]) -> float | None:
    pos = [s for s, e in zip(scores, errors) if e]
    neg = [s for s, e in zip(scores, errors) if not e]
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def analyze(out: Path):
    units = select()
    if (out / 'protocol.sha256').read_text().strip() != digest(PROTOCOL_FILE.read_bytes()):
        raise SystemExit('run used a different protocol')
    rows, excluded = [], []
    for u in units:
        row = {'claim_id': u['claim_id'], 'gold': u['gold']}
        if V2 and any(json.loads((out / f"{u['claim_id']}-{a}.meta.json").read_bytes())['status'] != 200 for a in ('STRING', 'LOGPROB')):
            excluded.append(u['claim_id'])
            continue
        for arm in ('STRING', 'LOGPROB'):
            name = f"{u['claim_id']}-{arm}"
            raw = (out / f'{name}.response.json').read_bytes()
            meta = json.loads((out / f'{name}.meta.json').read_bytes())
            if meta['response_sha256'] != digest(raw) or meta['request_sha256'] != digest((out / f'{name}.request.json').read_bytes()):
                raise SystemExit(f'{name}: recorded bytes changed')
            resp = json.loads(raw)
            choice = (resp.get('choices') or [{}])[0]
            if arm == 'STRING':
                text = (choice.get('message') or {}).get('content') or ''
                try:
                    value = json.loads(text)
                    ok = isinstance(value, dict) and sorted(value) == ['prediction', 'uncertainty'] \
                        and value['prediction'] in LABELS and isinstance(value['uncertainty'], str)
                except ValueError:
                    ok = False
                if ok:
                    score, how = string_score(value['uncertainty'])
                    row.update(string_pred=value['prediction'], string_uncertainty=value['uncertainty'],
                               string_score=score, string_score_rule=how)
                else:
                    row.update(string_pred='INVALID', string_uncertainty='UNPARSEABLE', string_score=1.0,
                               string_score_rule='INVALID')
            else:
                top = ((choice.get('logprobs') or {}).get('content') or [{}])[0].get('top_logprobs') or []
                lp = {t['token']: t['logprob'] for t in top if t['token'] in LETTERS}
                if len(lp) == 3:
                    z = max(lp.values())
                    probs = {LETTERS[k]: math.exp(v - z) for k, v in lp.items()}
                    total = sum(probs.values())
                    probs = {k: v / total for k, v in probs.items()}
                    pred = max(probs, key=probs.get)
                    entropy = -sum(p * math.log(p) for p in probs.values() if p > 0) / math.log(3)
                    row.update(logprob_pred=pred, logprob_probs={k: round(v, 6) for k, v in probs.items()},
                               logprob_entropy=round(entropy, 6), logprob_maxp=round(max(probs.values()), 6))
                else:
                    row.update(logprob_pred='INVALID', logprob_probs=None, logprob_entropy=1.0, logprob_maxp=0.0)
        rows.append(row)

    def arm_stats(rs):
        s_err = [int(r['string_pred'] != r['gold']) for r in rs]
        l_err = [int(r['logprob_pred'] != r['gold']) for r in rs]
        a_s = auroc([r['string_score'] for r in rs], s_err)
        a_l = auroc([r['logprob_entropy'] for r in rs], l_err)
        return s_err, l_err, a_s, a_l

    s_err, l_err, a_s, a_l = arm_stats(rows)
    valid = [r for r in rows if r['logprob_probs']]
    brier = sum((1 - r['logprob_maxp']) ** 2 if r['logprob_pred'] == r['gold'] else r['logprob_maxp'] ** 2 for r in valid) / len(valid)
    bins = [[] for _ in range(10)]
    for r in valid:
        bins[min(int(r['logprob_maxp'] * 10), 9)].append(r)
    ece = sum(len(b) / len(valid) * abs(sum(r['logprob_maxp'] for r in b) / len(b)
                                        - sum(r['logprob_pred'] == r['gold'] for r in b) / len(b)) for b in bins if b)
    rng = random.Random(PROTOCOL['metrics']['bootstrap'].split('seed ')[1].split(',')[0])
    boot = {'STRING': [], 'LOGPROB': [], 'DIFF': []}
    for _ in range(2000):
        sample = [rows[rng.randrange(len(rows))] for _ in rows]
        _, _, bs, bl = arm_stats(sample)
        if bs is not None and bl is not None:
            boot['STRING'].append(bs)
            boot['LOGPROB'].append(bl)
            boot['DIFF'].append(bl - bs)

    def ci(xs):
        xs = sorted(xs)
        return [round(xs[int(0.025 * len(xs))], 4), round(xs[int(0.975 * len(xs)) - 1], 4)] if xs else None

    diff_ci = ci(boot['DIFF'])
    decision = ('NUMERIC_BETTER' if diff_ci and diff_ci[0] > 0 else 'STRING_BETTER' if diff_ci and diff_ci[1] < 0
                else 'NOT_DISTINGUISHED')
    if V2 and (len(rows) < 100 or len(valid) < 100):
        decision = 'INSTRUMENT_NOT_QUALIFIED'
    from collections import Counter
    result = {'contract': 'hswm-numeric-uncertainty-result/v1', 'protocol_sha256': digest(PROTOCOL_FILE.read_bytes()),
              'units': len(rows), 'excluded_transport': len(excluded),
              'accuracy': {'STRING': round(1 - sum(s_err) / len(rows), 4), 'LOGPROB': round(1 - sum(l_err) / len(rows), 4)},
              'string_validity': Counter(r['string_score_rule'] for r in rows),
              'distinct_string_uncertainty_texts': len({r['string_uncertainty'] for r in rows}),
              'error_detection_auroc': {'STRING': round(a_s, 4) if a_s is not None else None,
                                        'LOGPROB': round(a_l, 4) if a_l is not None else None},
              'auroc_ci95': {'STRING': ci(boot['STRING']), 'LOGPROB': ci(boot['LOGPROB']), 'DIFF_LOGPROB_MINUS_STRING': diff_ci},
              'bootstrap_valid_resamples': len(boot['DIFF']),
              'logprob_calibration': {'brier': round(brier, 4), 'ece_10bin': round(ece, 4), 'valid': len(valid)},
              'decision': decision, 'rows': rows}
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    sys.argv = [a for a in sys.argv if not a.startswith('--protocol=')]
    action = sys.argv[1] if len(sys.argv) > 1 else ''
    if action == 'select':
        units = select()
        print(json.dumps([{k: u[k] for k in ('claim_id', 'doc_id', 'gold')} for u in units]))
    elif action == 'run':
        run(Path(sys.argv[2]))
    elif action == 'analyze':
        analyze(Path(sys.argv[2]))
    else:
        raise SystemExit(__doc__)
