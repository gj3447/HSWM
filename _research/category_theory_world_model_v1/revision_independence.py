#!/usr/bin/env python3
"""Measure append-only relabeling and parallel independence in HSWM canonical journals.

Reads every local `journal-objects` store under the given roots, chains commits by
predecessor digest, and for each lineage reports:

- write kinds: STRUCTURAL_ADD (new atom uid, revision 0), RELABEL (next revision of an
  existing atom with the same payload media type), RETYPE (next revision whose payload
  media type changed);
- adjacent-pair independence under append-only supersede semantics: A then B are
  independent when B neither reads nor writes an atom A writes, and A reads no atom B writes;
- a replay check: for each independent adjacent pair, apply B before A on a per-atom
  revision map and require every read in both receipts to still see the exact revision
  it recorded and every write to land on the expected next revision;
- the dependency-DAG critical path, i.e. the depth a per-atom lock would allow versus the
  fully serial global `expectedStateRevision` lock.

Read-only. No model call, no write to any journal.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load_store(directory: Path) -> list[dict]:
    """Return the commits of one store ordered by the predecessor chain."""
    records, by_digest = [], {}
    for path in sorted(directory.iterdir()):
        data = path.read_bytes()
        record = json.loads(data)
        by_digest[hashlib.sha256(data).hexdigest()] = record
        records.append(record)
    genesis = [r for r in records if r.get('_tag') == 'CanonicalAtomV2StateJournalGenesis']
    commits = [r for r in records if r.get('_tag') == 'CanonicalAtomV2StateJournalCommit']
    # A store may hold more than one lineage; order each by stateRevision and check the chain.
    ordered = sorted(commits, key=lambda r: (r['journalLineageId'], r['stateRevision']))
    for r in ordered:
        pred = (r.get('predecessor') or {}).get('sha256')
        if pred is not None and pred not in by_digest:
            raise ValueError(f'{directory}: predecessor {pred[:12]} missing')
    return genesis, ordered


def key(entry: dict) -> tuple:
    return (entry['lineageId'], entry['atomUid'])


def analyse(commits: list[dict]) -> dict:
    payload_type: dict[tuple, str] = {}
    kinds, bootstrap = Counter(), Counter()
    steps = []
    for index, c in enumerate(commits):
        receipt = c['receipt']
        reads = {key(e): e['revisionId'] for e in receipt.get('readSet', [])}
        media = {key(b['key']): b['payload']['mediaType'] for b in c.get('writeBindings', [])}
        writes = {}
        for e in receipt.get('writeSet', []):
            k = key(e)
            # The first commit of a lineage loads its initial atoms; count it separately.
            bucket = bootstrap if index == 0 else kinds
            if e['revisionId'] == 0:
                bucket['STRUCTURAL_ADD'] += 1
            elif payload_type.get(k) == media.get(k):
                bucket['RELABEL'] += 1
            else:
                bucket['RETYPE_OR_UNSEEN_PARENT'] += 1
            payload_type[k] = media.get(k)
            writes[k] = e['revisionId']
        steps.append({'reads': reads, 'writes': writes, 'revision': c['stateRevision']})

    def independent(a: dict, b: dict) -> bool:
        wa, wb = set(a['writes']), set(b['writes'])
        return not (wa & (set(b['reads']) | wb)) and not (wb & set(a['reads']))

    def replay_swapped(prefix_state: dict, a: dict, b: dict) -> bool:
        state = dict(prefix_state)
        for step in (b, a):
            for k, rev in step['reads'].items():
                if state.get(k) != rev:
                    return False
            for k, rev in step['writes'].items():
                if rev != state.get(k, -1) + 1:
                    return False
                state[k] = rev
        return True

    state: dict[tuple, int] = {}
    pairs = independent_pairs = replay_ok = 0
    for i, step in enumerate(steps):
        if i + 1 < len(steps):
            pairs += 1
            if independent(step, steps[i + 1]):
                independent_pairs += 1
                replay_ok += replay_swapped(state, step, steps[i + 1])
        for k, rev in step['reads'].items():
            # Reads that precede any recorded write are bootstrap atoms; seed them.
            state.setdefault(k, rev)
        for k, rev in step['writes'].items():
            state[k] = rev

    # Dependency DAG: j depends on i<j when they are not independent.
    depth = []
    for j, step in enumerate(steps):
        parents = [depth[i] for i in range(j) if not independent(steps[i], step)]
        depth.append(1 + max(parents, default=0))
    signature = hashlib.sha256(json.dumps([[sorted(map(list, s['reads'].items())), sorted(map(list, s['writes'].items()))]
                                           for s in steps]).encode()).hexdigest()
    return {'commits': len(steps), 'content_signature': signature, 'bootstrap_write_kinds': dict(bootstrap),
            'write_kinds': dict(kinds), 'adjacent_pairs': pairs,
            'independent_adjacent_pairs': independent_pairs, 'swapped_replay_ok': replay_ok,
            'critical_path': max(depth, default=0),
            'reads_per_commit': round(sum(len(s['reads']) for s in steps) / max(len(steps), 1), 2),
            'writes_per_commit': round(sum(len(s['writes']) for s in steps) / max(len(steps), 1), 2)}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root', action='append', type=Path, default=None,
                        help='directory to search for journal-objects (default: .hswm-local)')
    args = parser.parse_args()
    roots = args.root or [ROOT / '.hswm-local']
    stores = sorted({p for r in roots for p in r.rglob('journal-objects') if p.is_dir()})
    report, totals = [], Counter()
    seen_heads = {}
    for store in stores:
        genesis, commits = load_store(store)
        if not commits:
            continue
        by_lineage = defaultdict(list)
        for c in commits:
            by_lineage[c['journalLineageId']].append(c)
        for lineage, chain in sorted(by_lineage.items()):
            row = {'store': str(store.relative_to(ROOT)) if store.is_relative_to(ROOT) else str(store),
                   'lineage': lineage, **analyse(chain)}
            # Re-runs of the same fixture differ only in timestamps; count each read/write history once.
            head = row['content_signature']
            row['duplicate_of'] = seen_heads.get(head)
            seen_heads.setdefault(head, row['store'])
            report.append(row)
            if row['duplicate_of'] is None:
                totals['commits'] += row['commits']
                totals['adjacent_pairs'] += row['adjacent_pairs']
                totals['independent_adjacent_pairs'] += row['independent_adjacent_pairs']
                totals['swapped_replay_ok'] += row['swapped_replay_ok']
                totals['critical_path_sum'] += row['critical_path']
                totals['lineages'] += 1
                for k, v in row['write_kinds'].items():
                    totals['update_' + k] += v
                for k, v in row['bootstrap_write_kinds'].items():
                    totals['bootstrap_' + k] += v
                totals['updates_after_bootstrap'] += row['commits'] - 1
    print(json.dumps({'schema': 'hswm-revision-independence/v1', 'stores': len(stores),
                      'totals_unique_lineages': dict(totals), 'lineages': report}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
