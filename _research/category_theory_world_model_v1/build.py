#!/usr/bin/env python3
"""Bind category-theory papers and pinned open source to the HSWM world-model capabilities.

No network, model, package install, shared KG write or runtime learning.
Acquisition is owned by the existing research-source-archive CLI; this script
checks the captured bytes, writes the source lock, the SHACL shapes and the
native KG bundle. Adapted from _research/completion_foundations_v1/build.py.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
FOLDER = Path('_research/category_theory_world_model_v1')
CATALOG = FOLDER / 'sources.v1.json'
LOCK = FOLDER / 'source-lock.v1.json'
DOC = FOLDER / 'README.md'
USER = Path('docs/canon/sources/USER_PRIMARY_HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.txt')
QUERY = Path('ontology/queries/hswm_category_theory_world_model_2026-12-01')
SHAPES = QUERY / 'shapes.ttl'
BUNDLE = Path('ontology/development/HSWM_CATEGORY_THEORY_WORLD_MODEL_2026-12-01.v1.json')
CACHE = Path('.hswm-local/category-theory-world-model-20261201')
PREFIX = 'sym:Concept:hswm-category-theory-world-model-20261201-'
ROOT_UID = 'sym:AbstractNode:hswm-category-theory-world-model-20261201'
CAPABILITY_UID = 'sym:Concept:hswm-world-model-2026-10-26-'
ROLES = ('source', 'capability', 'condition', 'limitation', 'experiment')
CAPABILITIES = ('C1', 'C2', 'C3', 'C4', 'C5', 'C6')
EVIDENCE_KINDS = ('ARCHITECTURE', 'BENCHMARK', 'EMPIRICAL', 'METHOD', 'POSITION', 'THEOREM', 'THEORY', 'THEORY_BOOK')
NODE_ROLES = ('CT_ROOT', 'CT_USER_SOURCE', 'CT_CAPABILITY', 'CT_EXPERIMENT', 'CT_SOURCE', 'CT_CLAIM',
              'CT_CONDITION', 'CT_LIMITATION', 'CT_PARTICIPATION', 'CT_SEARCH')


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encoded(value: object) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()


def load(path: Path):
    return json.loads(path.read_bytes())


def write_bytes(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f'.tmp-{os.getpid()}')
    tmp.write_bytes(data)
    os.replace(tmp, path)


def bound_blob(archive: Path, row: dict) -> Path:
    path = (archive / row['blobPath']).resolve()
    if not path.is_relative_to(archive.resolve()) or not path.is_file():
        raise ValueError(f"{row['id']}: absent or escaping blob")
    if path.stat().st_size != row['size'] or digest(path.read_bytes()) != row['sha256']:
        raise ValueError(f"{row['id']}: blob digest/size mismatch")
    return path


def link(source: Path, destination: Path):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() or destination.is_symlink():
        if not destination.is_symlink() or destination.resolve() != source.resolve():
            raise ValueError(f'conflicting existing library item: {destination.name}')
    else:
        destination.symlink_to(os.path.relpath(source, destination.parent))


def capture(cache: Path) -> dict:
    """Rehash captures; inspect PDFs and the pinned source-file/archive pairing."""
    catalog = load(ROOT / CATALOG)
    archive = cache / 'sources'
    receipts = load(archive / 'manifest.receipt.v1.json')
    if receipts['manifestSha256'] != digest((ROOT / CATALOG).read_bytes()):
        raise ValueError('archive manifest differs from the selected source catalogue')
    audit = {r['sha256']: r for r in load(cache / 'audit.json')['bodies']}
    by_id = {r['id']: r for r in receipts['receipts']}
    expected = {r['id'] for r in catalog['sources']}
    if len(by_id) != len(receipts['receipts']) or set(by_id) != expected:
        raise ValueError('missing, duplicate or unexpected acquisition receipt')
    result = []
    for source in catalog['sources']:
        sid, meta = source['id'], source['metadata']
        receipt = by_id[sid]
        if receipt['originalUrl'] != source['url']:
            raise ValueError(f'{sid}: requested URL differs')
        row = {'id': sid, 'requested_url': source['url'], 'status': receipt['status'],
               'retrieved_at': receipt['retrievedAt'], 'final_url': receipt.get('finalUrl') or '',
               'version': meta['version'], 'resource_kind': meta['resource_kind']}
        if receipt['status'] != 'ARCHIVED':
            row.update(content_status='NOT_HYDRATED', failure=receipt['failure'])
            result.append(row)
            continue
        blob = bound_blob(archive, receipt)
        checked = audit[receipt['sha256']]
        if not checked['rawSha256Matches'] or not checked['rawByteLengthMatches']:
            raise ValueError(f'{sid}: capture audit failed')
        row.update(sha256=receipt['sha256'], byte_length=receipt['size'],
                   archive_path='sources/' + receipt['blobPath'],
                   content_status=checked['status'], media_type=receipt['responseHeaders']['contentType'] or '')
        kind = meta['resource_kind']
        if kind == 'PAPER':
            relative = Path('library/papers') / (sid + '.pdf')
            link(blob, cache / relative)
            row['local_path'] = str(CACHE / relative)
            if checked['status'] != 'VALID_PDF':
                raise ValueError(f'{sid}: downloaded body is not a readable PDF')
            row['pages'] = checked['pages']
            text_path = cache / 'library/text' / (sid + '.txt')
            text_path.parent.mkdir(parents=True, exist_ok=True)
            extracted = subprocess.run(['pdftotext', '-layout', str(blob), '-'],
                                       capture_output=True, check=True, timeout=60).stdout
            if len(extracted) > 8 * 1024 * 1024 or not extracted.strip():
                raise ValueError(f'{sid}: empty or oversized text extraction')
            if text_path.exists() and text_path.read_bytes() != extracted:
                raise ValueError(f'{sid}: existing derived text differs; retain it for review')
            text_path.write_bytes(extracted)
            row.update(text_path=str(CACHE / 'library/text' / (sid + '.txt')),
                       text_sha256=digest(extracted), text_representation='PDFTOTEXT_DERIVED_NOT_LAYOUT_EQUIVALENT')
            match = re.search(r'arxiv.org/pdf/([0-9.]+v[0-9]+)$', source['url'])
            if not match:
                raise ValueError(f'{sid}: paper URL is not a versioned arXiv PDF')
            found = match[1] in re.sub(r'\s+', '', extracted.decode(errors='replace'))
            row['version_check'] = 'ARXIV_VERSION_IN_BODY' if found else 'REQUEST_PIN_ONLY_BODY_VERSION_UNCONFIRMED'
        elif kind == 'CODE_ARCHIVE':
            selected = by_id[sid + '-file']
            selected_blob = bound_blob(archive, selected)
            with tarfile.open(blob, 'r:gz') as tar:
                members = tar.getmembers()
                if len(members) > 100000 or sum(m.size for m in members) > 1024 * 1024 * 1024:
                    raise ValueError(f'{sid}: archive inspection budget exceeded')
                roots = {PurePosixPath(m.name).parts[0] for m in members}
                if len(roots) != 1 or not next(iter(roots)).endswith(meta['commit']):
                    raise ValueError(f'{sid}: source archive root does not carry the pinned commit')
                top = next(iter(roots))
                member = tar.getmember(top + '/' + meta['selected_file'])
                if not member.isfile() or member.size > 4 * 1024 * 1024:
                    raise ValueError(f'{sid}: unsafe selected source member')
                stream = tar.extractfile(member)
                if stream is None or digest(stream.read()) != digest(selected_blob.read_bytes()):
                    raise ValueError(f'{sid}: raw source and source archive disagree')
                row.update(content_status='SOURCE_ARCHIVE_AND_SELECTED_FILE_MATCH',
                           commit=meta['commit'], selected_file_sha256=selected['sha256'],
                           archive_members=len(members), unpacked_byte_length=sum(m.size for m in members))
                # Only named small documentation files are materialized. Never execute/extract a tree.
                for name in ('README.md', 'README.rst', 'LICENSE', 'LICENSE.md', 'LICENSE.txt'):
                    try:
                        item = tar.getmember(top + '/' + name)
                    except KeyError:
                        continue
                    if not item.isfile() or item.size > 1024 * 1024:
                        continue
                    stream = tar.extractfile(item)
                    if stream is not None:
                        out = cache / 'library/code' / sid / name
                        out.parent.mkdir(parents=True, exist_ok=True)
                        data = stream.read()
                        if out.exists() and out.read_bytes() != data:
                            raise ValueError(f'{sid}: existing materialized documentation differs')
                        out.write_bytes(data)
            relative = Path('library/archives') / (sid + '-' + meta['commit'] + '.tar.gz')
            link(blob, cache / relative)
            row.update(local_path=str(CACHE / relative), version_check='COMMIT_URL_ARCHIVE_ROOT_AND_SELECTED_FILE_MATCH')
        else:
            relative = Path('library/code') / meta['parent_source'] / meta['selected_file']
            link(blob, cache / relative)
            row.update(content_status='PINNED_SOURCE_FILE', local_path=str(CACHE / relative),
                       commit=meta['commit'], version_check='MATCHED_TO_PINNED_ARCHIVE')
        result.append(row)
    return {'schema': 'hswm-category-theory-source-lock/v1',
            'catalog_sha256': digest((ROOT / CATALOG).read_bytes()),
            'archive_receipt_sha256': digest((archive / 'manifest.receipt.v1.json').read_bytes()),
            'audit_sha256': digest((cache / 'audit.json').read_bytes()),
            'boundary': 'OBSERVED_SOURCE_BYTES_NOT_SOURCE_TRUTH_OR_HSWM_EFFICACY', 'sources': result}


def verify(cache: Path, lock: dict) -> dict:
    missing = []
    if lock['catalog_sha256'] != digest((ROOT / CATALOG).read_bytes()):
        raise ValueError('catalogue drifted from the source lock')
    for path, key in ((cache / 'sources/manifest.receipt.v1.json', 'archive_receipt_sha256'),
                      (cache / 'audit.json', 'audit_sha256')):
        if not path.is_file():
            missing.append(path.name)
        elif digest(path.read_bytes()) != lock[key]:
            raise ValueError(f'{path.name}: acquisition metadata changed')
    for row in lock['sources']:
        if row['status'] != 'ARCHIVED':
            missing.append(row['id'])
            continue
        path = (cache / row['archive_path']).resolve()
        if not path.is_relative_to(cache.resolve()):
            raise ValueError('escaping archive path')
        if not path.is_file():
            missing.append(row['id'])
            continue
        if digest(path.read_bytes()) != row['sha256'] or path.stat().st_size != row['byte_length']:
            raise ValueError(f"{row['id']}: source bytes changed")
        for key, expected in (('local_path', row['sha256']), ('text_path', row.get('text_sha256'))):
            if key not in row:
                continue
            relative = PurePosixPath(row[key])
            if relative.is_absolute() or '..' in relative.parts or not relative.is_relative_to(CACHE.as_posix()):
                raise ValueError(f"{row['id']}: {key} escapes declared cache")
            local = (cache / relative.relative_to(CACHE.as_posix())).resolve()
            if not local.is_relative_to(cache.resolve()):
                raise ValueError(f"{row['id']}: {key} resolves outside cache")
            if not local.is_file():
                missing.append(f"{row['id']}:{key}")
            elif digest(local.read_bytes()) != expected:
                raise ValueError(f"{row['id']}: {key} bytes disagree with the lock")
    return {'status': 'NOT_HYDRATED' if missing else 'VERIFIED', 'sources': len(lock['sources']), 'missing': missing}


def uid(name: str) -> str:
    return ROOT_UID if name == 'root' else PREFIX + name


def node_iri(identity: str) -> str:
    return f'<urn:hswm:kg:node:{identity}>'


def turtle_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def make_shapes(catalog: dict, lock: dict) -> bytes:
    papers = [s for s in catalog['sources'] if s['metadata']['resource_kind'] == 'PAPER']
    archives = [s for s in catalog['sources'] if s['metadata']['resource_kind'] == 'CODE_ARCHIVE']
    total, searches = len(catalog['sources']), len(catalog['searches'])
    concepts = len(CAPABILITIES) + len(papers) + searches
    roles = ' '.join(turtle_string(r) for r in NODE_ROLES)
    kinds = ' '.join(turtle_string(k) for k in EVIDENCE_KINDS)
    caps = ' '.join(turtle_string(c) for c in CAPABILITIES)
    lines = [
        '@prefix kb: <https://hswm.invalid/kg-bundle-rdf/v1/> .',
        '@prefix p: <https://hswm.invalid/kg-bundle-rdf/v1/prop/> .',
        '@prefix r: <https://hswm.invalid/kg-bundle-rdf/v1/rel/> .',
        '@prefix role: <https://hswm.invalid/kg-bundle-rdf/v1/role/> .',
        '@prefix sh: <http://www.w3.org/ns/shacl#> .',
        '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
        '@prefix h: <https://hswm.invalid/category-theory-world-model/v1/> .',
        '',
        '# Generated by _research/category_theory_world_model_v1/build.py shapes; edit the generator.',
        'h:Owned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:property [ sh:path p:authority_class ; sh:in ("SECONDARY_AI" "USER_PRIMARY") ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:name ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:string ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:source_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:source_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        f' sh:property [ sh:path p:standard_graph_role ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({roles}) ] .',
        '',
        'h:AiOwned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:standard_graph_role ; sh:hasValue "CT_USER_SOURCE" ] ; sh:property [ sh:path p:authority_class ; sh:hasValue "USER_PRIMARY" ] ]',
        '  [ sh:property [ sh:path p:authority_class ; sh:hasValue "SECONDARY_AI" ] ;',
        '    sh:property [ sh:path p:source_binding_role ; sh:hasValue "LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT" ; sh:minCount 1 ; sh:maxCount 1 ] ]',
        ' ) .',
        '',
        'h:Root a sh:NodeShape ; sh:targetClass role:CT_ROOT ;',
        ' sh:property [ sh:path p:efficacy_status ; sh:hasValue "NOT_ASSESSED_BY_THIS_GRAPH" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:identity_position ; sh:hasValue "HSWM_IS_A_WORLD_MODEL" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:publication_status ; sh:hasValue "REPOSITORY_LOCAL" ; sh:maxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_SOURCE ; sh:qualifiedValueShape [ sh:class role:CT_SOURCE ] ; sh:qualifiedMinCount {total} ; sh:qualifiedMaxCount {total} ] ;',
        ' sh:property [ sh:path r:HAS_SOURCE ; sh:qualifiedValueShape [ sh:class role:CT_USER_SOURCE ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_SOURCE ; sh:minCount {total + 1} ; sh:maxCount {total + 1} ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:minCount {concepts} ; sh:maxCount {concepts} ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:CT_CAPABILITY ] ; sh:qualifiedMinCount {len(CAPABILITIES)} ; sh:qualifiedMaxCount {len(CAPABILITIES)} ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:CT_CLAIM ] ; sh:qualifiedMinCount {len(papers)} ; sh:qualifiedMaxCount {len(papers)} ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:CT_SEARCH ] ; sh:qualifiedMinCount {searches} ; sh:qualifiedMaxCount {searches} ] .',
        '',
        'h:User a sh:NodeShape ; sh:targetClass role:CT_USER_SOURCE ;',
        ' sh:property [ sh:path p:actor ; sh:hasValue "user" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:exact_user_text ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path [ sh:inversePath r:HAS_SOURCE ] ; sh:class role:CT_ROOT ; sh:minCount 1 ; sh:maxCount 1 ] .',
        '',
        'h:Source a sh:NodeShape ; sh:targetClass role:CT_SOURCE ;',
        ' sh:property [ sh:path p:source_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^(P[1-9][0-9]*|K[1-9][0-9]*(-file)?)$" ] ;',
        ' sh:property [ sh:path p:resource_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("PAPER" "CODE_ARCHIVE" "CODE_FILE") ] ;',
        ' sh:property [ sh:path p:source_authority ; sh:hasValue "EXTERNAL_PRIMARY" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:url ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^https://" ] ;',
        ' sh:property [ sh:path p:version ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        f' sh:property [ sh:path p:capability_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({caps}) ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:capture_status ; sh:hasValue "NOT_HYDRATED" ] ;',
        '    sh:property [ sh:path p:external_sha256 ; sh:hasValue "" ] ;',
        '    sh:property [ sh:path p:local_path ; sh:hasValue "" ] ]',
        '  [ sh:property [ sh:path p:capture_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("VALID_PDF" "SOURCE_ARCHIVE_AND_SELECTED_FILE_MATCH" "PINNED_SOURCE_FILE") ] ;',
        '    sh:property [ sh:path p:external_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        '    sh:property [ sh:path p:byte_length ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ;',
        '    sh:property [ sh:path p:local_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^\\\\.hswm-local/category-theory-world-model-20261201/library/" ] ]',
        ' ) .',
        '',
        'h:Claim a sh:NodeShape ; sh:targetClass role:CT_CLAIM ;',
        f' sh:property [ sh:path p:evidence_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({kinds}) ] ;',
        ' sh:property [ sh:path p:attribution ; sh:hasValue "SOURCE_AUTHORS_REVIEWER_PARAPHRASE" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:applicability ; sh:hasValue "HSWM_APPLICATION_PROPOSED_NOT_TRANSFERRED_PROOF" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:HAS_PARTICIPATION ; sh:class role:CT_PARTICIPATION ; sh:minCount 5 ; sh:maxCount 5 ] .',
        '',
        'h:Participant a sh:NodeShape ; sh:targetClass role:CT_PARTICIPATION ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:participant_role ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:ordinal ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 0 ; sh:maxInclusive 4 ] ;',
        ' sh:property [ sh:path [ sh:inversePath r:HAS_PARTICIPATION ] ; sh:class role:CT_CLAIM ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:or (',
    ]
    targets = {'source': 'CT_SOURCE', 'capability': 'CT_CAPABILITY', 'condition': 'CT_CONDITION',
               'limitation': 'CT_LIMITATION', 'experiment': 'CT_EXPERIMENT'}
    for ordinal, role in enumerate(ROLES):
        lines.append(f' [ sh:property [ sh:path p:participant_role ; sh:hasValue "{role}" ] ; sh:property [ sh:path p:ordinal ; sh:hasValue {ordinal} ] ; sh:property [ sh:path r:REFERENCES ; sh:class role:{targets[role]} ] ]')
    lines.append(' ) .')
    for role in ROLES:
        lines.append(f'h:Claim sh:property [ sh:path r:HAS_PARTICIPATION ; sh:qualifiedValueShape [ sh:property [ sh:path p:participant_role ; sh:hasValue "{role}" ] ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] .')
    lines += [
        '',
        'h:Experiment a sh:NodeShape ; sh:targetClass role:CT_EXPERIMENT ;',
        ' sh:property [ sh:path p:execution_status ; sh:hasValue "PROPOSED_NOT_RUN" ; sh:maxCount 1 ] .',
        'h:Capability a sh:NodeShape ; sh:targetClass role:CT_CAPABILITY ;',
        f' sh:property [ sh:path p:capability_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({caps}) ] ;',
        ' sh:property [ sh:path p:question ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:minCount 2 ; sh:maxCount 2 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:CT_EXPERIMENT ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class kb:Anchor ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] .',
        'h:Search a sh:NodeShape ; sh:targetClass role:CT_SEARCH ;',
        ' sh:property [ sh:path p:origin ; sh:hasValue "CURRENT_TURN_SEARCH" ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:class role:CT_SOURCE ; sh:minCount 1 ] .',
        '',
        'h:Edge a sh:NodeShape ; sh:targetClass kb:Relation ;',
        ' sh:property [ sh:path kb:authorityClass ; sh:hasValue "SECONDARY_AI" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path kb:status ; sh:hasValue "PROPOSED" ; sh:maxCount 1 ] ;',
        ' sh:or (',
    ]
    edges = [('HAS_SOURCE', 'REVIEWED_RESOURCE', 'CT_ROOT', 'CT_SOURCE'),
             ('HAS_SOURCE', 'USER_REQUEST', 'CT_ROOT', 'CT_USER_SOURCE'),
             ('HAS_CONCEPT', 'CAPABILITY_MEMBERSHIP', 'CT_ROOT', 'CT_CAPABILITY'),
             ('HAS_CONCEPT', 'CLAIM_MEMBERSHIP', 'CT_ROOT', 'CT_CLAIM'),
             ('HAS_CONCEPT', 'SEARCH_RECORD', 'CT_ROOT', 'CT_SEARCH'),
             ('HAS_PARTICIPATION', 'EVIDENCE_APPLICATION_ROLE', 'CT_CLAIM', 'CT_PARTICIPATION'),
             ('REFERENCES', 'PARTICIPANT_TARGET', 'CT_PARTICIPATION', None),
             ('REFERENCES', 'PROPOSED_TEST', 'CT_CAPABILITY', 'CT_EXPERIMENT'),
             ('REFERENCES', 'WORLD_MODEL_CAPABILITY_ANCHOR', 'CT_CAPABILITY', 'kb:Anchor'),
             ('REFERENCES', 'EXACT_ARCHIVE_MEMBER', 'CT_SOURCE', 'CT_SOURCE'),
             ('REFERENCES', 'IMPLEMENTATION_CANDIDATE', 'CT_SOURCE', 'CT_CAPABILITY'),
             ('REFERENCES', 'SEARCH_SELECTION', 'CT_SEARCH', 'CT_SOURCE')]
    for kind, scope, start, end in edges:
        clause = (f' [ sh:property [ sh:path kb:relationType ; sh:hasValue "{kind}" ] ; sh:property [ sh:path kb:scope ; sh:hasValue "{scope}" ] ;'
                  f' sh:property [ sh:path kb:from ; sh:class role:{start} ]')
        if end:
            clause += f' ; sh:property [ sh:path kb:to ; sh:class {end if ":" in end else "role:" + end} ]'
        lines.append(clause + ' ]')
    lines += [' ) .', '', '# Each application is bound to its own exact participants.']
    for item in papers:
        sid, cap = item['id'], item['metadata']['axis']
        values = [uid('source-' + sid), uid('capability-' + cap), uid('condition-' + sid),
                  uid('limitation-' + sid), uid('experiment-' + cap)]
        lines.append(f'h:{sid} a sh:NodeShape ; sh:targetNode {node_iri(uid("claim-" + sid))} ;')
        lines.append(' ;\n'.join(f' sh:property [ sh:path (r:HAS_PARTICIPATION r:REFERENCES) ; sh:hasValue {node_iri(v)} ]' for v in values) + ' .')
    lines += ['', '# Each source node carries the pinned locator and the captured digest.']
    captures = {r['id']: r for r in lock['sources']}
    for item in catalog['sources']:
        sid, m = item['id'], item['metadata']
        lines.append(f'h:Pin{sid.replace("-", "_")} a sh:NodeShape ; sh:targetNode {node_iri(uid("source-" + sid))} ;')
        lines.append(f' sh:property [ sh:path p:source_id ; sh:hasValue {turtle_string(sid)} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path p:version ; sh:hasValue {turtle_string(m["version"])} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path p:url ; sh:hasValue {turtle_string(item["url"])} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path p:capability_id ; sh:hasValue {turtle_string(m["axis"])} ; sh:maxCount 1 ] ;')
        lines.append(f' sh:property [ sh:path p:external_sha256 ; sh:hasValue {turtle_string(captures[sid].get("sha256", ""))} ; sh:maxCount 1 ] .')
    for archive in archives:
        lines.append(f'h:Archive{archive["id"]} a sh:NodeShape ; sh:targetNode {node_iri(uid("source-" + archive["id"]))} ;')
        lines.append(f' sh:property [ sh:path r:REFERENCES ; sh:hasValue {node_iri(uid("capability-" + archive["metadata"]["axis"]))} ; sh:minCount 1 ; sh:maxCount 1 ] .')
    return ('\n'.join(lines) + '\n').encode()


def make_bundle(catalog: dict, lock: dict) -> dict:
    nodes, relations = [], []
    bindings = {str(p): digest((ROOT / p).read_bytes()) for p in
                [CATALOG, LOCK, DOC, USER, FOLDER / 'build.py', *sorted(QUERY.glob('*.rq')), *sorted(QUERY.glob('*.ttl'))]}

    def node(name, role, title, **props):
        identity = uid(name)
        base = {'name': title, 'description': title, 'standard_graph_role': role, 'authority_class': 'SECONDARY_AI',
                'claim_boundary': 'SOURCE_CLAIMS_AND_REVIEW_MAPPING_NOT_TRANSFERRED_HSWM_PROOF',
                'projection_nonclaim': 'LOCAL_LITERATURE_GRAPH_NOT_CANONICAL_STATE_NOT_LEARNING_OR_EFFICACY',
                'status': 'SOURCE_BOUND_REVIEW', 'source_path': str(DOC), 'source_sha256': bindings[str(DOC)],
                'source_binding_role': 'LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT'}
        nodes.append({'uid': identity, 'labels': ['AbstractNode'] if name == 'root' else ['Concept'],
                      'properties': {**base, **props}})
        return identity

    def edge(a, b, kind='REFERENCES', scope='REVIEW_REFERENCE'):
        relations.append({'from_uid': a, 'to_uid': b, 'type': kind, 'scope': scope,
                          'authority_class': 'SECONDARY_AI', 'status': 'PROPOSED'})

    root = node('root', 'CT_ROOT', 'HSWM 월드모델의 범주론 근거와 오픈소스',
                description='HSWM 월드모델 여섯 능력에 범주론 논문·고정 커밋 오픈소스를 주장·조건·한계·다음 실험으로 결속한다.',
                efficacy_status='NOT_ASSESSED_BY_THIS_GRAPH', publication_status='REPOSITORY_LOCAL',
                identity_position='HSWM_IS_A_WORLD_MODEL', capture_count=len(lock['sources']),
                search_scope=catalog['selection_contract']['coverage'])
    user_text = (ROOT / USER).read_text(encoding='utf-8').rstrip('\n')
    user = node('user', 'CT_USER_SOURCE', 'HSWM에 범주론이 필요하다는 관점과 월드모델화 요청',
                description='사용자가 범주론의 필요성을 묻고 논문·오픈소스를 수집해 HSWM 월드모델로 연결하라고 요청한 원문.',
                authority_class='USER_PRIMARY', actor='user', exact_user_text=user_text,
                claim_boundary='EXACT_USER_STATEMENT', source_path=str(USER), source_sha256=bindings[str(USER)],
                status='USER_WORDS_WITH_ATTRIBUTED_METADATA')
    del nodes[-1]['properties']['source_binding_role']
    edge(root, user, 'HAS_SOURCE', 'USER_REQUEST')
    for cap, req in catalog['requirements'].items():
        c = node('capability-' + cap, 'CT_CAPABILITY', req['name'], capability_id=cap, question=req['question'])
        t = node('experiment-' + cap, 'CT_EXPERIMENT', req['experiment'], capability_id=cap, execution_status='PROPOSED_NOT_RUN')
        edge(root, c, 'HAS_CONCEPT', 'CAPABILITY_MEMBERSHIP')
        edge(c, t, 'REFERENCES', 'PROPOSED_TEST')
        edge(c, CAPABILITY_UID + req['anchor'], 'REFERENCES', 'WORLD_MODEL_CAPABILITY_ANCHOR')
    captures = {x['id']: x for x in lock['sources']}
    for item in catalog['sources']:
        sid, m, c = item['id'], item['metadata'], captures[item['id']]
        source = node('source-' + sid, 'CT_SOURCE', m['title'], source_id=sid,
                      resource_kind=m['resource_kind'], version=m['version'], url=item['url'], capability_id=m['axis'],
                      source_authority='EXTERNAL_PRIMARY', capture_status=c['content_status'],
                      external_sha256=c.get('sha256', ''), byte_length=c.get('byte_length', 0),
                      local_path=c.get('local_path', ''), version_check=c.get('version_check', 'UNAVAILABLE'),
                      locator=m.get('locator', m.get('selected_file', '')), commit=m.get('commit', ''),
                      license_reported=m.get('license_reported', ''), review_status=m['review_status'],
                      authors=m.get('authors', m.get('repository', '')), **({'year': m['year']} if 'year' in m else {}))
        edge(root, source, 'HAS_SOURCE', 'REVIEWED_RESOURCE')
        if m['resource_kind'] == 'CODE_FILE':
            edge(source, uid('source-' + m['parent_source']), 'REFERENCES', 'EXACT_ARCHIVE_MEMBER')
            continue
        if m['resource_kind'] == 'CODE_ARCHIVE':
            edge(source, uid('capability-' + m['axis']), 'REFERENCES', 'IMPLEMENTATION_CANDIDATE')
            continue
        claim = node('claim-' + sid, 'CT_CLAIM', m['claim'], source_id=sid, capability_id=m['axis'],
                     evidence_kind=m['evidence_kind'], attribution='SOURCE_AUTHORS_REVIEWER_PARAPHRASE',
                     applicability='HSWM_APPLICATION_PROPOSED_NOT_TRANSFERRED_PROOF', locator=m['locator'])
        condition = node('condition-' + sid, 'CT_CONDITION', m['condition'], source_id=sid)
        limitation = node('limitation-' + sid, 'CT_LIMITATION', m['limitation'], source_id=sid)
        targets = (source, uid('capability-' + m['axis']), condition, limitation, uid('experiment-' + m['axis']))
        for ordinal, (role, target) in enumerate(zip(ROLES, targets, strict=True)):
            part = node(f'part-{sid}-{role}', 'CT_PARTICIPATION', f'{sid} {role}',
                        participant_role=role, ordinal=ordinal, source_id=sid)
            edge(claim, part, 'HAS_PARTICIPATION', 'EVIDENCE_APPLICATION_ROLE')
            edge(part, target, 'REFERENCES', 'PARTICIPANT_TARGET')
        edge(root, claim, 'HAS_CONCEPT', 'CLAIM_MEMBERSHIP')
    for search in catalog['searches']:
        q = node('search-' + search['id'], 'CT_SEARCH', search['query'], search_id=search['id'],
                 capability_id=search['axis'], searched_on=search['searched_on'], origin=search['origin'])
        edge(root, q, 'HAS_CONCEPT', 'SEARCH_RECORD')
        for sid in search['selected_sources']:
            edge(q, uid('source-' + sid), 'REFERENCES', 'SEARCH_SELECTION')
    anchors = [{'uid': CAPABILITY_UID + req['anchor'], 'name': f'월드모델 능력 {cap} {req["name"]}',
                'required_labels': ['Concept']} for cap, req in catalog['requirements'].items()]
    return {'schema_version': 'hswm-category-theory-world-model/v1', 'bundle_uid': ROOT_UID,
            'status': 'SOURCE_BOUND_LITERATURE_AND_CODE_REVIEW',
            'nonclaim': 'NOT_CANON_NOT_RUNTIME_LEARNING_NOT_HSWM_EFFICACY',
            'authority_boundary': 'User words are USER_PRIMARY; external source claims, reviewer mappings and observed bytes remain distinct.',
            'source_accessed_on': '2026-12-01',
            'artifact_bindings': [{'path': p, 'sha256': h} for p, h in sorted(bindings.items())],
            'expected_counts': {'nodes': len(nodes), 'anchors': len(anchors), 'relations': len(relations)},
            'anchors': anchors, 'nodes': nodes, 'relations': relations}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['capture', 'verify', 'shapes', 'build'])
    parser.add_argument('--cache', type=Path, default=ROOT / CACHE)
    parser.add_argument('--check', action='store_true', help='compare existing shapes/graph instead of writing')
    args = parser.parse_args()
    if args.check and args.action not in ('shapes', 'build'):
        parser.error('--check applies only to shapes and build')
    if args.action == 'capture':
        result = capture(args.cache.resolve())
        target = ROOT / LOCK
        if target.exists() and load(target) != result:
            raise ValueError('existing source lock differs; preserve it and create a reviewed successor')
        write_bytes(target, encoded(result))
        print(json.dumps({'status': 'CAPTURE_BOUND', 'sources': len(result['sources'])}))
    elif args.action == 'verify':
        result = verify(args.cache.resolve(), load(ROOT / LOCK))
        print(json.dumps(result))
        return 0 if result['status'] == 'VERIFIED' else 3
    elif args.action == 'shapes':
        data = make_shapes(load(ROOT / CATALOG), load(ROOT / LOCK))
        if args.check:
            if (ROOT / SHAPES).read_bytes() != data:
                raise ValueError('current shapes differ from their generator inputs')
        else:
            write_bytes(ROOT / SHAPES, data)
        print(json.dumps({'status': 'SHAPES_CHECKED' if args.check else 'SHAPES_BUILT', 'bytes': len(data)}))
    else:
        result = make_bundle(load(ROOT / CATALOG), load(ROOT / LOCK))
        if args.check:
            if load(ROOT / BUNDLE) != result:
                raise ValueError('current graph differs from its bound inputs')
        else:
            write_bytes(ROOT / BUNDLE, encoded(result))
        print(json.dumps({'status': 'GRAPH_CHECKED' if args.check else 'GRAPH_BUILT', **result['expected_counts']}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
