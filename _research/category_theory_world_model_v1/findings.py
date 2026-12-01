#!/usr/bin/env python3
"""Verify reader findings against captured source bytes and bind them to HSWM targets.

Actions
  merge DIR   read reader outputs (DIR/*.json), verify every excerpt against the local
              library, recompute page/line locators and write findings.v1.json
  verify      re-check the committed findings against the local library (NOT_HYDRATED if absent)
  shapes      write the SHACL shapes for the findings graph
  build       write the native KG bundle for the findings graph

No network, model, package install, shared KG write or code execution from archives.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import tarfile

ROOT = Path(__file__).resolve().parents[2]
FOLDER = Path('_research/category_theory_world_model_v1')
CATALOG = FOLDER / 'sources.v1.json'
LOCK = FOLDER / 'source-lock.v1.json'
TARGETS = FOLDER / 'targets.v1.json'
FINDINGS = FOLDER / 'findings.v1.json'
DOC = FOLDER / 'FINDINGS.md'
QUERY = Path('ontology/queries/hswm_category_theory_findings_2026-12-01')
SHAPES = QUERY / 'shapes.ttl'
BUNDLE = Path('ontology/development/HSWM_CATEGORY_THEORY_FINDINGS_2026-12-01.v1.json')
BASE_BUNDLE = Path('ontology/development/HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.v1.json')
CACHE = Path('.hswm-local/category-theory-world-model-20261201')
PREFIX = 'sym:Concept:hswm-category-theory-findings-20261201-'
ROOT_UID = 'sym:AbstractNode:hswm-category-theory-findings-20261201'
BASE_PREFIX = 'sym:Concept:hswm-category-theory-world-model-20261201-'

LOCATOR_KINDS = ('DEFINITION', 'THEOREM', 'LEMMA', 'PROPOSITION', 'COROLLARY', 'ALGORITHM', 'EXAMPLE',
                 'COUNTEREXAMPLE', 'SECTION', 'CODE_FUNCTION', 'CODE_TYPE', 'NO_DIRECT_USE')
RELATION_KINDS = ('FORMALIZES', 'ALGORITHM_FOR', 'EVALUATION_METHOD', 'IMPLEMENTATION_REFERENCE',
                  'COUNTEREXAMPLE_TO', 'BOUNDARY_CONDITION', 'NO_DIRECT_USE')
STRENGTHS = ('DIRECT', 'ADAPTATION_REQUIRED', 'ANALOGY_ONLY', 'NONE')
CAPABILITIES = ('C1', 'C2', 'C3', 'C4', 'C5', 'C6')
TEXT_FIELDS = ('contribution', 'how_to_use', 'preconditions', 'gap', 'test')
# Fixed participation roles; targets follow at ordinals 5.. in reader order.
ROLES = ('locator', 'capability', 'precondition', 'gap', 'test')
NODE_ROLES = ('CTF_ROOT', 'CTF_TARGET', 'CTF_LOCATOR', 'CTF_FINDING', 'CTF_PARTICIPATION',
              'CTF_PRECONDITION', 'CTF_GAP', 'CTF_TEST')


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load(path: Path):
    return json.loads(path.read_bytes())


def write_bytes(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f'.tmp-{os.getpid()}')
    tmp.write_bytes(data)
    os.replace(tmp, path)


def encoded(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()


def squash(text: str) -> str:
    return re.sub(r'\s+', ' ', text).strip()


def squash_map(text: str) -> tuple[str, list[int]]:
    """Whitespace-squashed text plus, for each output char, its index in the original."""
    out, index, space = [], [], False
    for i, ch in enumerate(text):
        if ch.isspace():
            if out and not space:
                out.append(' ')
                index.append(i)
            space = True
        else:
            out.append(ch)
            index.append(i)
            space = False
    return ''.join(out), index


def lock_rows() -> dict:
    return {r['id']: r for r in load(ROOT / LOCK)['sources']}


def paper_text(cache: Path, row: dict) -> bytes | None:
    path = cache / PurePosixPath(row['text_path']).relative_to(CACHE.as_posix())
    if not path.is_file():
        return None
    data = path.read_bytes()
    if digest(data) != row['text_sha256']:
        raise ValueError(f"{row['id']}: derived text changed since the source lock")
    return data


def code_member(cache: Path, row: dict, code_path: str) -> tuple[bytes, str] | None:
    archive = cache / PurePosixPath(row['local_path']).relative_to(CACHE.as_posix())
    if not archive.exists():
        return None
    if digest(archive.read_bytes()) != row['sha256']:
        raise ValueError(f"{row['id']}: archive bytes changed since the source lock")
    with tarfile.open(archive, 'r:gz') as tar:
        top = PurePosixPath(tar.getmembers()[0].name).parts[0]
        relative = PurePosixPath(code_path)
        if relative.parts and relative.parts[0] == top:
            relative = PurePosixPath(*relative.parts[1:])
        if relative.is_absolute() or '..' in relative.parts:
            raise ValueError(f"{row['id']}: code path escapes the archive")
        try:
            member = tar.getmember(f'{top}/{relative}')
        except KeyError:
            return None
        if not member.isfile() or member.size > 8 * 1024 * 1024:
            return None
        stream = tar.extractfile(member)
        return (stream.read(), str(relative)) if stream else None


def locate(item: dict, cache: Path, rows: dict) -> dict:
    """Return machine-checked locator fields or a rejection reason."""
    sid = item['source_id']
    row = rows.get(sid)
    if row is None or row.get('status') != 'ARCHIVED':
        return {'rejected': 'UNKNOWN_OR_UNCAPTURED_SOURCE'}
    excerpt = squash(item.get('excerpt') or '')
    if not 40 <= len(excerpt) <= 600:
        return {'rejected': 'EXCERPT_LENGTH'}
    if row['resource_kind'] == 'PAPER':
        data = paper_text(cache, row)
        if data is None:
            return {'rejected': 'NOT_HYDRATED'}
        text = data.decode('utf-8', errors='replace')
        flat, index = squash_map(text)
        at = flat.find(excerpt)
        if at < 0:
            return {'rejected': 'EXCERPT_NOT_FOUND'}
        page = text.count('\f', 0, index[at]) + 1
        return {'page': page, 'page_claimed': item.get('page'), 'excerpt': excerpt,
                'excerpt_sha256': digest(excerpt.encode()), 'evidence_path': row['text_path'],
                'evidence_sha256': row['text_sha256'], 'evidence_kind': 'PDFTOTEXT_DERIVED_TEXT',
                'code_path': '', 'code_lines': ''}
    if row['resource_kind'] != 'CODE_ARCHIVE':
        return {'rejected': 'CITE_THE_ARCHIVE_NOT_THE_FILE_SLICE'}
    found = code_member(cache, row, item.get('code_path') or '')
    if found is None:
        return {'rejected': 'CODE_PATH_NOT_IN_ARCHIVE'}
    data, relative = found
    text = data.decode('utf-8', errors='replace')
    flat, index = squash_map(text)
    at = flat.find(excerpt)
    if at < 0:
        return {'rejected': 'EXCERPT_NOT_FOUND'}
    start = text.count('\n', 0, index[at]) + 1
    end = text.count('\n', 0, index[at + len(excerpt) - 1]) + 1
    return {'page': 0, 'page_claimed': None, 'excerpt': excerpt, 'excerpt_sha256': digest(excerpt.encode()),
            'evidence_path': f"{row['local_path']}::{relative}", 'evidence_sha256': digest(data),
            'evidence_kind': 'PINNED_ARCHIVE_MEMBER', 'code_path': relative, 'code_lines': f'{start}-{end}',
            'code_lines_claimed': item.get('code_lines')}


def merge(directory: Path, cache: Path) -> dict:
    rows, targets = lock_rows(), {t['id'] for t in load(ROOT / TARGETS)['targets']}
    accepted, rejected, seen = [], [], set()
    for path in sorted(directory.glob('G*.json')):
        group = load(path)
        for item in group['findings']:
            reason = None
            if item.get('locator_kind') not in LOCATOR_KINDS or item.get('relation_kind') not in RELATION_KINDS \
                    or item.get('strength') not in STRENGTHS or item.get('capability') not in CAPABILITIES:
                reason = 'ENUM'
            elif any(t not in targets for t in item.get('target_ids', [])) or len(item.get('target_ids', [])) > 3:
                reason = 'UNKNOWN_TARGET'
            elif (item['relation_kind'] == 'NO_DIRECT_USE') != (item['strength'] == 'NONE') or \
                    (item['strength'] != 'NONE' and not item.get('target_ids')):
                reason = 'NO_USE_CONSISTENCY'
            elif not all(isinstance(item.get(k), str) and item[k].strip() for k in TEXT_FIELDS):
                reason = 'MISSING_TEXT'
            located = {} if reason else locate(item, cache, rows)
            reason = reason or located.get('rejected')
            key = (item.get('source_id'), squash(item.get('excerpt') or ''), tuple(item.get('target_ids', [])))
            if not reason and key in seen:
                reason = 'DUPLICATE'
            if reason:
                rejected.append({'finding_id': item.get('finding_id'), 'source_id': item.get('source_id'), 'reason': reason})
                continue
            seen.add(key)
            accepted.append({'finding_id': item['finding_id'], 'source_id': item['source_id'],
                             'locator_kind': item['locator_kind'], 'locator_label': squash(item['locator_label']),
                             **{k: v for k, v in located.items() if k != 'rejected'},
                             'target_ids': item['target_ids'], 'capability': item['capability'],
                             'relation_kind': item['relation_kind'], 'strength': item['strength'],
                             **{k: squash(item[k]) for k in TEXT_FIELDS}})
    return {'schema': 'hswm-category-theory-findings/v1', 'recorded_on': '2026-12-01', 'authority': 'SECONDARY_AI',
            'boundary': 'Reader mappings verified for excerpt presence only; usefulness for HSWM is a proposal, not a measured effect.',
            'lock_sha256': digest((ROOT / LOCK).read_bytes()), 'targets_sha256': digest((ROOT / TARGETS).read_bytes()),
            'reader_outputs': [{'file': p.name, 'sha256': digest(p.read_bytes())} for p in sorted(directory.glob('G*.json'))],
            'rejected': rejected, 'findings': accepted}


VERDICTS = {'UPHOLD': 'DIRECT', 'DOWNGRADE_ADAPTATION': 'ADAPTATION_REQUIRED', 'DOWNGRADE_ANALOGY': 'ANALOGY_ONLY'}


def review(doc: dict, directory: Path) -> dict:
    """Apply adversarial verdicts to DIRECT findings; keep the reader label and the reason."""
    verdicts, outputs = {}, []
    for path in sorted(directory.glob('R*.json')):
        outputs.append({'file': path.name, 'sha256': digest(path.read_bytes())})
        data = load(path)
        for v in data['verdicts']:
            if v['finding_id'] in verdicts:
                raise ValueError(f"{v['finding_id']}: reviewed twice")
            if v['verdict'] not in (*VERDICTS, 'REJECT') or not v.get('reason', '').strip():
                raise ValueError(f"{v['finding_id']}: invalid verdict")
            verdicts[v['finding_id']] = {**v, 'reviewer': data['reviewer']}
    direct = {f['finding_id'] for f in doc['findings'] if f.get('reader_strength', f['strength']) == 'DIRECT'}
    if set(verdicts) != direct:
        raise ValueError(f'review must cover exactly the DIRECT findings: {sorted(set(verdicts) ^ direct)}')
    kept = []
    for f in doc['findings']:
        f = {k: v for k, v in f.items() if not k.startswith('review_')}
        f['reader_strength'] = f.get('reader_strength', f['strength'])
        v = verdicts.get(f['finding_id'])
        if v is None:
            f.update(review_verdict='NOT_REVIEWED', strength=f['reader_strength'])
        elif v['verdict'] == 'REJECT':
            doc['rejected'].append({'finding_id': f['finding_id'], 'source_id': f['source_id'], 'reason': 'REVIEW_REJECTED',
                                    'review_reason': squash(v['reason']), 'reviewer': v['reviewer']})
            continue
        else:
            f.update(review_verdict=v['verdict'], strength=VERDICTS[v['verdict']], review_reason=squash(v['reason']),
                     review_checked=squash(v.get('checked_hswm', '')), reviewer=v['reviewer'])
        kept.append(f)
    doc['rejected'] = [r for r in doc['rejected'] if r['reason'] != 'REVIEW_REJECTED' or r['finding_id'] in verdicts]
    return {**doc, 'review_outputs': outputs, 'findings': kept}


def verify(cache: Path, doc: dict) -> dict:
    rows, missing = lock_rows(), []
    if doc['lock_sha256'] != digest((ROOT / LOCK).read_bytes()):
        raise ValueError('source lock drifted since the findings were verified')
    for f in doc['findings']:
        located = locate({**f, 'code_path': f['code_path'] or None}, cache, rows)
        if located.get('rejected') == 'NOT_HYDRATED' or (located.get('rejected') == 'CODE_PATH_NOT_IN_ARCHIVE'
                                                         and not (cache / 'sources').exists()):
            missing.append(f['finding_id'])
        elif located.get('rejected') or located['excerpt_sha256'] != f['excerpt_sha256'] or \
                located['page'] != f['page'] or located['code_lines'] != f['code_lines']:
            raise ValueError(f"{f['finding_id']}: excerpt or locator no longer matches the captured source")
    return {'status': 'NOT_HYDRATED' if missing else 'VERIFIED', 'findings': len(doc['findings']), 'missing': missing}


def uid(name: str) -> str:
    return ROOT_UID if name == 'root' else PREFIX + name


def iri(identity: str) -> str:
    return f'<urn:hswm:kg:node:{identity}>'


def lit(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def make_shapes(doc: dict, targets: dict) -> bytes:
    findings = doc['findings']
    n = len(findings)
    locators = len({(f['source_id'], f['excerpt_sha256']) for f in findings})
    roles = ' '.join(lit(r) for r in NODE_ROLES)
    lines = [
        '@prefix kb: <https://hswm.invalid/kg-bundle-rdf/v1/> .',
        '@prefix p: <https://hswm.invalid/kg-bundle-rdf/v1/prop/> .',
        '@prefix r: <https://hswm.invalid/kg-bundle-rdf/v1/rel/> .',
        '@prefix role: <https://hswm.invalid/kg-bundle-rdf/v1/role/> .',
        '@prefix sh: <http://www.w3.org/ns/shacl#> .',
        '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
        '@prefix h: <https://hswm.invalid/category-theory-findings/v1/> .',
        '',
        '# Generated by _research/category_theory_world_model_v1/findings.py shapes; edit the generator.',
        'h:Owned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:property [ sh:path p:authority_class ; sh:hasValue "SECONDARY_AI" ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:name ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:string ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:source_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        f' sh:property [ sh:path p:standard_graph_role ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({roles}) ] .',
        '',
        'h:Root a sh:NodeShape ; sh:targetClass role:CTF_ROOT ;',
        ' sh:property [ sh:path p:efficacy_status ; sh:hasValue "NOT_ASSESSED_BY_THIS_GRAPH" ; sh:maxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:CTF_FINDING ] ; sh:qualifiedMinCount {n} ; sh:qualifiedMaxCount {n} ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:CTF_TARGET ] ; sh:qualifiedMinCount {len(targets)} ; sh:qualifiedMaxCount {len(targets)} ] ;',
        f' sh:property [ sh:path r:HAS_SOURCE ; sh:class role:CTF_LOCATOR ; sh:minCount {locators} ; sh:maxCount {locators} ] .',
        '',
        'h:Target a sh:NodeShape ; sh:targetClass role:CTF_TARGET ;',
        ' sh:property [ sh:path p:target_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^(T-[A-Z-]+|CR-[0-7]|FCL-[1-8]|G-[A-Z-]+)$" ] ;',
        ' sh:property [ sh:path p:target_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("IMPLEMENTATION" "OBLIGATION" "OPEN_GAP") ] ;',
        ' sh:property [ sh:path p:target_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:target_content_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        ' sh:property [ sh:path p:status_claim ; sh:hasValue "TARGET_LISTED_NOT_STATUS_ASSESSED" ; sh:maxCount 1 ] .',
        '',
        'h:Locator a sh:NodeShape ; sh:targetClass role:CTF_LOCATOR ;',
        f' sh:property [ sh:path p:locator_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({" ".join(lit(k) for k in LOCATOR_KINDS)}) ] ;',
        ' sh:property [ sh:path p:excerpt ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 40 ] ;',
        ' sh:property [ sh:path p:excerpt_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        ' sh:property [ sh:path p:evidence_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        ' sh:property [ sh:path p:verification ; sh:hasValue "EXCERPT_FOUND_IN_CAPTURED_BYTES" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:class kb:Anchor ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:evidence_kind ; sh:hasValue "PDFTOTEXT_DERIVED_TEXT" ] ; sh:property [ sh:path p:page ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ]',
        '  [ sh:property [ sh:path p:evidence_kind ; sh:hasValue "PINNED_ARCHIVE_MEMBER" ] ; sh:property [ sh:path p:code_lines ; sh:pattern "^[0-9]+-[0-9]+$" ] ]',
        ' ) .',
        '',
        'h:Finding a sh:NodeShape ; sh:targetClass role:CTF_FINDING ;',
        f' sh:property [ sh:path p:relation_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({" ".join(lit(k) for k in RELATION_KINDS)}) ] ;',
        f' sh:property [ sh:path p:strength ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({" ".join(lit(k) for k in STRENGTHS)}) ] ;',
        ' sh:property [ sh:path p:applicability ; sh:hasValue "HSWM_USE_PROPOSED_NOT_MEASURED" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:review_verdict ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("NOT_REVIEWED" "UPHOLD" "DOWNGRADE_ADAPTATION" "DOWNGRADE_ANALOGY") ] ;',
        ' sh:property [ sh:path p:reader_strength ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:HAS_PARTICIPATION ; sh:class role:CTF_PARTICIPATION ; sh:minCount 5 ; sh:maxCount 8 ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:strength ; sh:hasValue "NONE" ] ; sh:property [ sh:path p:relation_kind ; sh:hasValue "NO_DIRECT_USE" ] ]',
        '  [ sh:property [ sh:path p:strength ; sh:in ("DIRECT" "ADAPTATION_REQUIRED" "ANALOGY_ONLY") ] ;',
        '    sh:property [ sh:path r:HAS_PARTICIPATION ; sh:qualifiedValueShape [ sh:property [ sh:path p:participant_role ; sh:hasValue "target" ] ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 3 ] ]',
        ' ) .',
    ]
    lines += [
        'h:Test a sh:NodeShape ; sh:targetClass role:CTF_TEST ;',
        ' sh:property [ sh:path p:execution_status ; sh:hasValue "PROPOSED_NOT_RUN" ; sh:minCount 1 ; sh:maxCount 1 ] .',
        '# A reader DIRECT label is never final without an adversarial verdict and its reason.',
        'h:Reviewed a sh:NodeShape ; sh:targetClass role:CTF_FINDING ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:reader_strength ; sh:in ("ADAPTATION_REQUIRED" "ANALOGY_ONLY" "NONE") ] ; sh:property [ sh:path p:review_verdict ; sh:hasValue "NOT_REVIEWED" ] ]',
        '  [ sh:property [ sh:path p:reader_strength ; sh:hasValue "DIRECT" ] ; sh:property [ sh:path p:review_verdict ; sh:in ("UPHOLD" "DOWNGRADE_ADAPTATION" "DOWNGRADE_ANALOGY") ] ;',
        '    sh:property [ sh:path p:review_reason ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ]',
        ' ) .',
        'h:VerdictStrength a sh:NodeShape ; sh:targetClass role:CTF_FINDING ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:review_verdict ; sh:hasValue "NOT_REVIEWED" ] ]',
        '  [ sh:property [ sh:path p:review_verdict ; sh:hasValue "UPHOLD" ] ; sh:property [ sh:path p:strength ; sh:hasValue "DIRECT" ] ]',
        '  [ sh:property [ sh:path p:review_verdict ; sh:hasValue "DOWNGRADE_ADAPTATION" ] ; sh:property [ sh:path p:strength ; sh:hasValue "ADAPTATION_REQUIRED" ] ]',
        '  [ sh:property [ sh:path p:review_verdict ; sh:hasValue "DOWNGRADE_ANALOGY" ] ; sh:property [ sh:path p:strength ; sh:hasValue "ANALOGY_ONLY" ] ]',
        ' ) .']
    for role in ROLES:
        lines.append(f'h:Finding sh:property [ sh:path r:HAS_PARTICIPATION ; sh:qualifiedValueShape [ sh:property [ sh:path p:participant_role ; sh:hasValue "{role}" ] ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] .')
    classes = {'locator': 'role:CTF_LOCATOR', 'capability': 'kb:Anchor', 'precondition': 'role:CTF_PRECONDITION',
               'gap': 'role:CTF_GAP', 'test': 'role:CTF_TEST'}
    lines += ['', 'h:Participant a sh:NodeShape ; sh:targetClass role:CTF_PARTICIPATION ;',
              ' sh:property [ sh:path r:REFERENCES ; sh:minCount 1 ; sh:maxCount 1 ] ;',
              ' sh:property [ sh:path p:ordinal ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 0 ; sh:maxInclusive 7 ] ;',
              ' sh:property [ sh:path [ sh:inversePath r:HAS_PARTICIPATION ] ; sh:class role:CTF_FINDING ; sh:minCount 1 ; sh:maxCount 1 ] ;',
              ' sh:or (']
    for ordinal, role in enumerate(ROLES):
        lines.append(f'  [ sh:property [ sh:path p:participant_role ; sh:hasValue "{role}" ] ; sh:property [ sh:path p:ordinal ; sh:hasValue {ordinal} ] ; sh:property [ sh:path r:REFERENCES ; sh:class {classes[role]} ] ]')
    lines.append('  [ sh:property [ sh:path p:participant_role ; sh:hasValue "target" ] ; sh:property [ sh:path p:ordinal ; sh:in (5 6 7) ] ; sh:property [ sh:path r:REFERENCES ; sh:class role:CTF_TARGET ] ]')
    lines += [' ) .', '',
              'h:Edge a sh:NodeShape ; sh:targetClass kb:Relation ;',
              ' sh:property [ sh:path kb:authorityClass ; sh:hasValue "SECONDARY_AI" ; sh:maxCount 1 ] ;',
              ' sh:property [ sh:path kb:status ; sh:hasValue "PROPOSED" ; sh:maxCount 1 ] ;',
              ' sh:or (']
    edges = [('HAS_CONCEPT', 'FINDING_MEMBERSHIP', 'role:CTF_ROOT', 'role:CTF_FINDING'),
             ('HAS_CONCEPT', 'TARGET_MEMBERSHIP', 'role:CTF_ROOT', 'role:CTF_TARGET'),
             ('HAS_SOURCE', 'VERIFIED_LOCATOR', 'role:CTF_ROOT', 'role:CTF_LOCATOR'),
             ('HAS_PARTICIPATION', 'FINDING_ROLE', 'role:CTF_FINDING', 'role:CTF_PARTICIPATION'),
             ('REFERENCES', 'PARTICIPANT_TARGET', 'role:CTF_PARTICIPATION', None),
             ('REFERENCES', 'CAPTURED_SOURCE_ANCHOR', 'role:CTF_LOCATOR', 'kb:Anchor')]
    for kind, scope, start, end in edges:
        clause = (f'  [ sh:property [ sh:path kb:relationType ; sh:hasValue "{kind}" ] ; sh:property [ sh:path kb:scope ; sh:hasValue "{scope}" ] ;'
                  f' sh:property [ sh:path kb:from ; sh:class {start} ]')
        if end:
            clause += f' ; sh:property [ sh:path kb:to ; sh:class {end} ]'
        lines.append(clause + ' ]')
    lines += [' ) .', '', '# Each finding is bound to its exact verified locator and its listed targets in order.']
    for f in findings:
        fid = f['finding_id']
        lines.append(f'h:F_{fid.replace("-", "_")} a sh:NodeShape ; sh:targetNode {iri(uid("finding-" + fid))} ;')
        props = [f' sh:property [ sh:path (r:HAS_PARTICIPATION r:REFERENCES) ; sh:hasValue {iri(uid(locator_name(f)))} ]',
                 f' sh:property [ sh:path (r:HAS_PARTICIPATION r:REFERENCES) ; sh:hasValue {iri(BASE_PREFIX + "capability-" + f["capability"])} ]',
                 f' sh:property [ sh:path p:strength ; sh:hasValue {lit(f["strength"])} ]']
        props += [f' sh:property [ sh:path (r:HAS_PARTICIPATION r:REFERENCES) ; sh:hasValue {iri(uid("target-" + t))} ]' for t in f['target_ids']]
        props.append(f' sh:property [ sh:path r:HAS_PARTICIPATION ; sh:qualifiedValueShape [ sh:property [ sh:path p:participant_role ; sh:hasValue "target" ] ] ; sh:qualifiedMinCount {len(f["target_ids"])} ; sh:qualifiedMaxCount {len(f["target_ids"])} ]')
        lines.append(' ;\n'.join(props) + ' .')
    lines += ['', '# Locators carry the machine-checked excerpt digest and position.']
    unique = {locator_name(f): f for f in findings}
    for name, f in sorted(unique.items()):
        lines.append(f'h:L_{name.replace("-", "_")} a sh:NodeShape ; sh:targetNode {iri(uid(name))} ;')
        lines.append(f' sh:property [ sh:path p:excerpt_sha256 ; sh:hasValue {lit(f["excerpt_sha256"])} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path p:source_id ; sh:hasValue {lit(f["source_id"])} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path r:REFERENCES ; sh:hasValue {iri(BASE_PREFIX + "source-" + f["source_id"])} ] .')
    return ('\n'.join(lines) + '\n').encode()


def locator_name(f: dict) -> str:
    return f"locator-{f['source_id']}-{f['excerpt_sha256'][:12]}"


def make_bundle(doc: dict, targets: dict) -> dict:
    nodes, relations, made = [], [], set()
    bindings = {str(p): digest((ROOT / p).read_bytes()) for p in
                [FINDINGS, TARGETS, DOC, FOLDER / 'findings.py', *sorted(QUERY.glob('*.rq')), *sorted(QUERY.glob('*.ttl'))]}

    def node(name, role, title, **props):
        identity = uid(name)
        if identity in made:
            return identity
        made.add(identity)
        base = {'name': title, 'description': title, 'standard_graph_role': role, 'authority_class': 'SECONDARY_AI',
                'claim_boundary': 'READER_MAPPING_WITH_VERIFIED_EXCERPT_NOT_HSWM_PROOF',
                'projection_nonclaim': 'LOCAL_LITERATURE_GRAPH_NOT_CANONICAL_STATE_NOT_LEARNING_OR_EFFICACY',
                'status': 'SOURCE_BOUND_REVIEW', 'source_path': str(DOC), 'source_sha256': bindings[str(DOC)]}
        nodes.append({'uid': identity, 'labels': ['AbstractNode'] if name == 'root' else ['Concept'], 'properties': {**base, **props}})
        return identity

    def edge(a, b, kind, scope):
        relations.append({'from_uid': a, 'to_uid': b, 'type': kind, 'scope': scope,
                          'authority_class': 'SECONDARY_AI', 'status': 'PROPOSED'})

    findings = doc['findings']
    root = node('root', 'CTF_ROOT', 'HSWM에 쓸 수 있는 범주론 원문 위치',
                description='정독한 논문·코드의 검증된 발췌 위치를 HSWM 구현·의무·공백 대상과 능력에 n항으로 결속한다.',
                efficacy_status='NOT_ASSESSED_BY_THIS_GRAPH', finding_count=len(findings),
                rejected_count=len(doc['rejected']), publication_status='REPOSITORY_LOCAL')
    for t in targets.values():
        node('target-' + t['id'], 'CTF_TARGET', t['symbols'] + ' — ' + t['description'], target_id=t['id'], target_kind=t['kind'],
             target_path=t['path'], target_content_sha256=t['content_sha256'], target_git_blob=t.get('git_blob', ''),
             target_commit_status=t.get('owner_commit_status', ''), status_claim='TARGET_LISTED_NOT_STATUS_ASSESSED')
        edge(root, uid('target-' + t['id']), 'HAS_CONCEPT', 'TARGET_MEMBERSHIP')
    anchors = {}
    for cap in CAPABILITIES:
        anchors[BASE_PREFIX + 'capability-' + cap] = {'uid': BASE_PREFIX + 'capability-' + cap,
                                                      'name': f'범주론 그래프 능력 {cap}', 'required_labels': ['Concept']}
    for f in findings:
        fid, lname = f['finding_id'], locator_name(f)
        if uid(lname) not in made:
            node(lname, 'CTF_LOCATOR', f"{f['source_id']} {f['locator_label']}", source_id=f['source_id'],
                 locator_kind=f['locator_kind'], locator_label=f['locator_label'], excerpt=f['excerpt'],
                 excerpt_sha256=f['excerpt_sha256'], evidence_kind=f['evidence_kind'], evidence_path=f['evidence_path'],
                 evidence_sha256=f['evidence_sha256'], verification='EXCERPT_FOUND_IN_CAPTURED_BYTES',
                 **({'page': f['page']} if f['evidence_kind'] == 'PDFTOTEXT_DERIVED_TEXT' else
                    {'code_path': f['code_path'], 'code_lines': f['code_lines']}))
            edge(root, uid(lname), 'HAS_SOURCE', 'VERIFIED_LOCATOR')
            anchor = BASE_PREFIX + 'source-' + f['source_id']
            anchors[anchor] = {'uid': anchor, 'name': f"수집 자료 {f['source_id']}", 'required_labels': ['Concept']}
            edge(uid(lname), anchor, 'REFERENCES', 'CAPTURED_SOURCE_ANCHOR')
        finding = node('finding-' + fid, 'CTF_FINDING', f['contribution'], finding_id=fid, source_id=f['source_id'],
                       capability_id=f['capability'], relation_kind=f['relation_kind'], strength=f['strength'],
                       how_to_use=f['how_to_use'], applicability='HSWM_USE_PROPOSED_NOT_MEASURED',
                       reader_strength=f['reader_strength'], review_verdict=f['review_verdict'],
                       **({'review_reason': f['review_reason'], 'review_checked': f['review_checked']}
                          if f['review_verdict'] != 'NOT_REVIEWED' else {}))
        edge(root, finding, 'HAS_CONCEPT', 'FINDING_MEMBERSHIP')
        pre = node('precondition-' + fid, 'CTF_PRECONDITION', f['preconditions'], finding_id=fid)
        gap = node('gap-' + fid, 'CTF_GAP', f['gap'], finding_id=fid)
        test = node('test-' + fid, 'CTF_TEST', f['test'], finding_id=fid, execution_status='PROPOSED_NOT_RUN')
        parts = [('locator', uid(lname)), ('capability', BASE_PREFIX + 'capability-' + f['capability']),
                 ('precondition', pre), ('gap', gap), ('test', test)]
        parts += [('target', uid('target-' + t)) for t in f['target_ids']]
        for ordinal, (role, target) in enumerate(parts):
            part = node(f'part-{fid}-{ordinal}', 'CTF_PARTICIPATION', f'{fid} {role}', participant_role=role,
                        ordinal=ordinal, finding_id=fid)
            edge(finding, part, 'HAS_PARTICIPATION', 'FINDING_ROLE')
            edge(part, target, 'REFERENCES', 'PARTICIPANT_TARGET')
    return {'schema_version': 'hswm-category-theory-findings/v1', 'bundle_uid': ROOT_UID,
            'status': 'SOURCE_BOUND_READER_FINDINGS',
            'nonclaim': 'NOT_CANON_NOT_RUNTIME_LEARNING_NOT_HSWM_EFFICACY',
            'authority_boundary': 'Excerpts are verified source bytes; reader mappings, preconditions, gaps and tests are SECONDARY_AI proposals.',
            'source_accessed_on': '2026-12-01',
            'artifact_bindings': [{'path': p, 'sha256': h} for p, h in sorted(bindings.items())],
            'expected_counts': {'nodes': len(nodes), 'anchors': len(anchors), 'relations': len(relations)},
            'anchors': sorted(anchors.values(), key=lambda a: a['uid']), 'nodes': nodes, 'relations': relations}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=['merge', 'review', 'verify', 'shapes', 'build'])
    parser.add_argument('directory', nargs='?', type=Path)
    parser.add_argument('--cache', type=Path, default=ROOT / CACHE)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    targets = {t['id']: t for t in load(ROOT / TARGETS)['targets']}
    if args.action == 'merge':
        if not args.directory:
            parser.error('merge needs the reader output directory')
        doc = merge(args.directory, args.cache.resolve())
        write_bytes(ROOT / FINDINGS, encoded(doc))
        print(json.dumps({'status': 'FINDINGS_MERGED', 'accepted': len(doc['findings']), 'rejected': len(doc['rejected'])}))
    elif args.action == 'review':
        if not args.directory:
            parser.error('review needs the reviewer output directory')
        doc = review(load(ROOT / FINDINGS), args.directory)
        write_bytes(ROOT / FINDINGS, encoded(doc))
        from collections import Counter
        print(json.dumps({'status': 'REVIEW_APPLIED', 'findings': len(doc['findings']),
                          'verdicts': Counter(f['review_verdict'] for f in doc['findings']),
                          'review_rejected': sum(r['reason'] == 'REVIEW_REJECTED' for r in doc['rejected'])}))
    elif args.action == 'verify':
        result = verify(args.cache.resolve(), load(ROOT / FINDINGS))
        print(json.dumps(result))
        return 0 if result['status'] == 'VERIFIED' else 3
    elif args.action == 'shapes':
        data = make_shapes(load(ROOT / FINDINGS), targets)
        if args.check:
            if (ROOT / SHAPES).read_bytes() != data:
                raise ValueError('current shapes differ from their generator inputs')
        else:
            write_bytes(ROOT / SHAPES, data)
        print(json.dumps({'status': 'SHAPES_CHECKED' if args.check else 'SHAPES_BUILT', 'bytes': len(data)}))
    else:
        result = make_bundle(load(ROOT / FINDINGS), targets)
        if args.check:
            if load(ROOT / BUNDLE) != result:
                raise ValueError('current graph differs from its bound inputs')
        else:
            write_bytes(ROOT / BUNDLE, encoded(result))
        print(json.dumps({'status': 'GRAPH_CHECKED' if args.check else 'GRAPH_BUILT', **result['expected_counts']}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
