#!/usr/bin/env python3
"""Could two HSWM journal commits be merged by a join on per-atom revision vectors?

HSWM serialises every canonical commit behind one global `expectedStateRevision` lock, so the
recorded journals are linear chains. This script asks the counterfactual algebraic question
on the recorded commits: had two adjacent commits been written concurrently from the same base,
which merge would they need?

  INDEPENDENT    disjoint writes and neither reads what the other writes: the per-atom maximum
                 (a join in the product of chains) is the sequential result in either order
                 (the Lean `swap` theorem in formal/HSWMAppendOnlyIndependence.lean).
  READ_WRITE     disjoint writes, but one reads an atom the other writes: the revision vectors
                 still join, but the reader's guard saw a stale revision, so the join is not a
                 valid HSWM state without re-validation.
  WRITE_WRITE    both write the same atom: both produce revision r+1 of that atom, so a vector
                 join is undefined and an atom-content merge (a CRDT on the payload) is needed.

It also counts, for WRITE_WRITE pairs, whether the clashing atoms carried the same payload
media type (a necessary condition for any content-level merge rule). Read only; reuses the
journal loader of _research/category_theory_world_model_v1/revision_independence.py and the
same duplicate-lineage rule (identical read/write histories are counted once).
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('ri', ROOT / '_research/category_theory_world_model_v1/revision_independence.py')
ri = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ri)


def steps_of(chain):
    out = []
    for c in chain:
        receipt = c['receipt']
        reads = {ri.key(e) for e in receipt.get('readSet', [])}
        writes = {ri.key(e) for e in receipt.get('writeSet', [])}
        media = {ri.key(b['key']): b['payload']['mediaType'] for b in c.get('writeBindings', [])}
        out.append((reads, writes, media))
    return out


def main():
    stores = sorted({p for p in (ROOT / '.hswm-local').rglob('journal-objects') if p.is_dir()})
    totals, seen, media_same = Counter(), set(), Counter()
    per_store = []
    for store in stores:
        _, commits = ri.load_store(store)
        by_lineage = defaultdict(list)
        for c in commits:
            by_lineage[c['journalLineageId']].append(c)
        for lineage, chain in sorted(by_lineage.items()):
            steps = steps_of(chain)
            signature = hashlib.sha256(json.dumps([[sorted(map(list, r)), sorted(map(list, w))] for r, w, _ in steps]).encode()).hexdigest()
            if signature in seen:
                continue
            seen.add(signature)
            counts = Counter()
            # Pair 0 involves the bootstrap commit; it is skipped as in revision_independence.py's update counts.
            for (ra, wa, ma), (rb, wb, mb) in zip(steps[1:], steps[2:]):
                if wa & wb:
                    kind = 'WRITE_WRITE'
                    media_same['same' if all(ma.get(k) == mb.get(k) for k in wa & wb) else 'different'] += 1
                elif (wa & rb) or (wb & ra):
                    kind = 'READ_WRITE'
                else:
                    kind = 'INDEPENDENT'
                counts[kind] += 1
            totals.update(counts)
            per_store.append({'store': str(store.relative_to(ROOT)), 'lineage': lineage, 'commits': len(chain), **counts})
    pairs = sum(totals.values())
    print(json.dumps({'schema': 'hswm-journal-merge-classes/v1', 'stores': len(stores), 'unique_lineages': len(per_store),
                      'adjacent_update_pairs': pairs, 'classes': dict(totals),
                      'write_write_payload_media_type': dict(media_same), 'lineages': per_store}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
