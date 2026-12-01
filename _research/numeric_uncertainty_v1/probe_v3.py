#!/usr/bin/env python3
"""Same-prediction uncertainty probe (protocol.v3.json).

  run OUT       one request per unit (v2 STRING request + logprobs); raw bytes written under OUT
  analyze OUT [V2_OUT]   recompute both signals on the same prediction; V2_OUT enables the
                         reproduction check against the v2 STRING responses

Reuses the unit selection, string score rule and AUROC of probe.py unchanged. Stdlib only.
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
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.argv, _argv = sys.argv[:1] + ['--protocol=protocol.v2.json'], sys.argv
sys.path.insert(0, str(HERE))
import probe as v2  # noqa: E402  (v2 module: selection, request text, string score, AUROC)
sys.argv = _argv

PROTOCOL_FILE = HERE / 'protocol.v3.json'
PROTOCOL = json.loads(PROTOCOL_FILE.read_bytes())
LABELS = v2.LABELS
digest = v2.digest


def request(u: dict) -> dict:
    body = v2.request(u, 'STRING')
    return {**body, 'logprobs': True, 'top_logprobs': 20}


def run(out: Path):
    units = v2.select()
    out.mkdir(parents=True, exist_ok=False)
    (out / 'protocol.sha256').write_text(digest(PROTOCOL_FILE.read_bytes()) + '\n')
    endpoint = PROTOCOL['model']['endpoint'] + '/chat/completions'
    timeout = PROTOCOL['budget']['timeout_seconds_per_request']
    sent = 0
    for u in units:
        if sent >= PROTOCOL['budget']['max_requests']:
            raise SystemExit('request budget exhausted')
        name = str(u['claim_id'])
        body = json.dumps(request(u), ensure_ascii=False).encode()
        (out / f'{name}.request.json').write_bytes(body)
        started = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(endpoint, body, {'Content-Type': 'application/json'}),
                                        timeout=timeout) as r:
                raw, status = r.read(), r.status
        except Exception as e:  # recorded, never retried
            raw, status = json.dumps({'transport_error': str(e)[:500]}).encode(), 0
        sent += 1
        (out / f'{name}.response.json').write_bytes(raw)
        (out / f'{name}.meta.json').write_text(json.dumps({'status': status, 'seconds': round(time.time() - started, 3),
                                                           'request_sha256': digest(body), 'response_sha256': digest(raw)}))
    print(json.dumps({'status': 'RUN_COMPLETE', 'units': len(units), 'sent': sent}))


def numeric(content: str, tokens: list[dict], label: str):
    """Return (probs, captured_mass, reason) for the token at the start of the prediction value."""
    # Post-run deviation (recorded in README): vLLM returns the stop token in the logprob tokens but
    # not in the content, so one trailing '<|im_end|>' token is dropped before the equality check.
    if tokens and tokens[-1]['token'] == '<|im_end|>':
        tokens = tokens[:-1]
    if ''.join(t['token'] for t in tokens) != content:
        return None, 0.0, 'TOKENS_DO_NOT_MATCH_CONTENT'
    m = re.search(r'"prediction"\s*:\s*"', content)
    if not m:
        return None, 0.0, 'NO_PREDICTION_KEY'
    offset, start = m.end(), 0
    for t in tokens:
        end = start + len(t['token'])
        if start <= offset < end:
            prefix = t['token'][:offset - start]
            mass = {k: 0.0 for k in LABELS}
            for alt in t.get('top_logprobs') or []:
                if not alt['token'].startswith(prefix):
                    continue
                rest = alt['token'][len(prefix):]
                owners = [k for k in LABELS if rest and k.startswith(rest)]
                if len(owners) == 1:
                    mass[owners[0]] += math.exp(alt['logprob'])
            generated = t['token'][len(prefix):]
            owners = [k for k in LABELS if generated and k.startswith(generated)]
            if owners != [label]:
                return None, 0.0, 'GENERATED_TOKEN_NOT_PARSED_LABEL'
            captured = sum(mass.values())
            return {k: v / captured for k, v in mass.items()}, captured, 'OK'
        start = end
    return None, 0.0, 'OFFSET_NOT_IN_TOKENS'


def analyze(out: Path, v2_out: Path | None):
    if (out / 'protocol.sha256').read_text().strip() != digest(PROTOCOL_FILE.read_bytes()):
        raise SystemExit('run used a different protocol')
    rows, reasons, reproduced = [], Counter(), Counter()
    for u in v2.select():
        name = str(u['claim_id'])
        raw = (out / f'{name}.response.json').read_bytes()
        meta = json.loads((out / f'{name}.meta.json').read_bytes())
        if meta['response_sha256'] != digest(raw) or meta['request_sha256'] != digest((out / f'{name}.request.json').read_bytes()):
            raise SystemExit(f'{name}: recorded bytes changed')
        resp = json.loads(raw)
        choice = (resp.get('choices') or [{}])[0]
        content = (choice.get('message') or {}).get('content') or ''
        if v2_out:
            old = json.loads((v2_out / f'{name}-STRING.response.json').read_bytes())
            reproduced[((old.get('choices') or [{}])[0].get('message') or {}).get('content') == content] += 1
        row = {'claim_id': u['claim_id'], 'gold': u['gold'], 'valid': False}
        try:
            value = json.loads(content)
            ok = isinstance(value, dict) and sorted(value) == ['prediction', 'uncertainty'] \
                and value['prediction'] in LABELS and isinstance(value['uncertainty'], str)
        except ValueError:
            ok = False
        if meta['status'] != 200:
            reasons['TRANSPORT'] += 1
        elif not ok:
            reasons['STRING_CONTRACT_INVALID'] += 1
            row['pred'] = 'INVALID'
        else:
            probs, captured, why = numeric(content, (choice.get('logprobs') or {}).get('content') or [], value['prediction'])
            reasons[why] += 1
            row['pred'] = value['prediction']
            if probs:
                s, how = v2.string_score(value['uncertainty'])
                entropy = -sum(p * math.log(p) for p in probs.values() if p > 0) / math.log(3)
                row.update(valid=True, uncertainty=value['uncertainty'], string_score=s, string_rule=how,
                           probs={k: round(v, 6) for k, v in probs.items()}, captured_mass=round(captured, 6),
                           numeric_entropy=round(entropy, 6), maxp=round(max(probs.values()), 6),
                           numeric_argmax_agrees=max(probs, key=probs.get) == value['prediction'])
        rows.append(row)

    valid = [r for r in rows if r['valid']]
    err = lambda rs: [int(r['pred'] != r['gold']) for r in rs]

    def both(rs):
        e = err(rs)
        return v2.auroc([r['string_score'] for r in rs], e), v2.auroc([r['numeric_entropy'] for r in rs], e)

    a_s, a_n = both(valid)
    rng = random.Random('20261201')
    boot = {'STRING': [], 'NUMERIC': [], 'DIFF': []}
    for _ in range(2000):
        sample = [valid[rng.randrange(len(valid))] for _ in valid]
        bs, bn = both(sample)
        if bs is not None and bn is not None:
            boot['STRING'].append(bs)
            boot['NUMERIC'].append(bn)
            boot['DIFF'].append(bn - bs)

    def ci(xs):
        xs = sorted(xs)
        return [round(xs[int(0.025 * len(xs))], 4), round(xs[int(0.975 * len(xs)) - 1], 4)] if xs else None

    bins = [[] for _ in range(10)]
    for r in valid:
        bins[min(int(r['maxp'] * 10), 9)].append(r)
    correct = lambda r: r['pred'] == r['gold']
    ece = sum(len(b) / len(valid) * abs(sum(r['maxp'] for r in b) / len(b) - sum(map(correct, b)) / len(b)) for b in bins if b)
    brier = sum((1 - r['maxp']) ** 2 if correct(r) else r['maxp'] ** 2 for r in valid) / len(valid)
    if not valid:
        raise SystemExit(json.dumps({'decision': 'INSTRUMENT_NOT_QUALIFIED', 'validity_reasons': reasons}))
    errors = sum(err(valid))
    diff = ci(boot['DIFF'])
    decision = ('NUMERIC_BETTER' if diff and diff[0] > 0 else 'STRING_BETTER' if diff and diff[1] < 0 else 'NOT_DISTINGUISHED')
    if len(valid) < 100 or min(errors, len(valid) - errors) < 15:
        decision = 'INSTRUMENT_NOT_QUALIFIED'
    print(json.dumps({
        'contract': 'hswm-numeric-uncertainty-result/v3', 'protocol_sha256': digest(PROTOCOL_FILE.read_bytes()),
        'units': len(rows), 'valid': len(valid), 'validity_reasons': reasons,
        'accuracy_all_units': round(sum(r.get('pred') == r['gold'] for r in rows) / len(rows), 4),
        'accuracy_valid': round(1 - errors / len(valid), 4), 'errors_valid': errors,
        'string_rule_counts': Counter(r['string_rule'] for r in valid),
        'distinct_uncertainty_texts': len({r['uncertainty'] for r in valid}),
        'numeric_argmax_agrees_with_generated': sum(r['numeric_argmax_agrees'] for r in valid),
        'captured_mass_min': min(r['captured_mass'] for r in valid),
        'error_detection_auroc': {'STRING': round(a_s, 4) if a_s is not None else None,
                                  'NUMERIC': round(a_n, 4) if a_n is not None else None},
        'auroc_ci95': {'STRING': ci(boot['STRING']), 'NUMERIC': ci(boot['NUMERIC']), 'DIFF_NUMERIC_MINUS_STRING': diff},
        'numeric_calibration': {'brier': round(brier, 4), 'ece_10bin': round(ece, 4)},
        'reproduced_v2_string_content': dict(reproduced) if v2_out else None,
        'decision': decision, 'rows': rows}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    action = sys.argv[1] if len(sys.argv) > 1 else ''
    if action == 'run':
        run(Path(sys.argv[2]))
    elif action == 'analyze':
        analyze(Path(sys.argv[2]), Path(sys.argv[3]) if len(sys.argv) > 3 else None)
    else:
        raise SystemExit(__doc__)
