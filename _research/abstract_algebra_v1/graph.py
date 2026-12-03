#!/usr/bin/env python3
"""Build the abstract-algebra graph for HSWM: what can be used now, where, with which code and evidence.

  shapes [--check]   write/compare ontology/queries/hswm_abstract_algebra_2026-12-03/shapes.ttl
  build  [--check]   write/compare the native KG bundle v2

Competency questions (queries in the same folder):
  uses.rq         Which usable item applies to which HSWM site, through which pinned code/API and
                  which papers, with what status and measured effect?
  sites.rq        Per HSWM site: anchor into the category-theory findings graph and usable items.
  experiments.rq  Which experiments ran, on which result bytes, with what outcome; which are blocked?
  claims.rq       Per axis: source claim, HSWM condition and limitation of every paper.
  sources.rq      Pinned locator and captured digest of every source.
  identity.rq     The user's words and their binding.

Inputs: sources.v1.json, source-lock.v1.json, uses.v1.json, result files, README.md. No network.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = Path('_research/abstract_algebra_v1')
CATALOG, LOCK, USES, DOC = FOLDER / 'sources.v1.json', FOLDER / 'source-lock.v1.json', FOLDER / 'uses.v1.json', FOLDER / 'README.md'
USER = Path('docs/canon/sources/USER_PRIMARY_HSWM_ABSTRACT_ALGEBRA_2026-12-03.txt')
QUERY = Path('ontology/queries/hswm_abstract_algebra_2026-12-03')
SHAPES = QUERY / 'shapes.ttl'
BUNDLE = Path('ontology/development/HSWM_ABSTRACT_ALGEBRA_2026-12-03.v1.json')
CACHE_PREFIX = '.hswm-local/abstract-algebra-20261203/library/'
PREFIX = 'sym:Concept:hswm-abstract-algebra-20261203-'
ROOT_UID = 'sym:AbstractNode:hswm-abstract-algebra-20261203'
ROLES = ('AA_ROOT', 'AA_USER_SOURCE', 'AA_AXIS', 'AA_SOURCE', 'AA_CLAIM', 'AA_SITE', 'AA_USE', 'AA_EXPERIMENT', 'AA_SEARCH')
KINDS = ('ARCHITECTURE', 'EMPIRICAL', 'METHOD', 'THEOREM', 'THEORY', 'THEORY_BOOK')
EDGES = [  # type, scope, from role, to role (None = external anchor)
    ('HAS_SOURCE', 'REVIEWED_RESOURCE', 'AA_ROOT', 'AA_SOURCE'),
    ('HAS_SOURCE', 'USER_REQUEST', 'AA_ROOT', 'AA_USER_SOURCE'),
    ('HAS_CONCEPT', 'AXIS_MEMBERSHIP', 'AA_ROOT', 'AA_AXIS'),
    ('HAS_CONCEPT', 'CLAIM_MEMBERSHIP', 'AA_ROOT', 'AA_CLAIM'),
    ('HAS_CONCEPT', 'SITE_MEMBERSHIP', 'AA_ROOT', 'AA_SITE'),
    ('HAS_CONCEPT', 'USE_MEMBERSHIP', 'AA_ROOT', 'AA_USE'),
    ('HAS_CONCEPT', 'EXPERIMENT_MEMBERSHIP', 'AA_ROOT', 'AA_EXPERIMENT'),
    ('HAS_CONCEPT', 'SEARCH_RECORD', 'AA_ROOT', 'AA_SEARCH'),
    ('REFERENCES', 'CLAIM_SOURCE', 'AA_CLAIM', 'AA_SOURCE'),
    ('REFERENCES', 'CLAIM_AXIS', 'AA_CLAIM', 'AA_AXIS'),
    ('REFERENCES', 'IMPLEMENTATION_CANDIDATE', 'AA_SOURCE', 'AA_AXIS'),
    ('REFERENCES', 'EXACT_ARCHIVE_MEMBER', 'AA_SOURCE', 'AA_SOURCE'),
    ('REFERENCES', 'USE_AXIS', 'AA_USE', 'AA_AXIS'),
    ('REFERENCES', 'APPLIES_TO', 'AA_USE', 'AA_SITE'),
    ('REFERENCES', 'IMPLEMENTED_BY', 'AA_USE', 'AA_SOURCE'),
    ('REFERENCES', 'GROUNDED_IN', 'AA_USE', 'AA_SOURCE'),
    ('REFERENCES', 'TESTED_BY', 'AA_USE', 'AA_EXPERIMENT'),
    ('REFERENCES', 'HSWM_TARGET_ANCHOR', 'AA_SITE', None),
    ('REFERENCES', 'SEARCH_SELECTION', 'AA_SEARCH', 'AA_SOURCE'),
]


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load(path: Path):
    return json.loads((ROOT / path).read_bytes())


def write_bytes(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f'.tmp-{os.getpid()}')
    tmp.write_bytes(data)
    os.replace(tmp, path)


def uid(name: str) -> str:
    return ROOT_UID if name == 'root' else PREFIX + name


def iri(identity: str) -> str:
    return f'<urn:hswm:kg:node:{identity}>'


def lit(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def inputs():
    catalog, lock, uses = load(CATALOG), load(LOCK), load(USES)
    results = sorted({e['result_path'] for e in uses['experiments'] if e['result_path']})
    return catalog, lock, uses, results


def make_bundle() -> dict:
    catalog, lock, uses, results = inputs()
    paths = [CATALOG, LOCK, USES, DOC, USER, FOLDER / 'graph.py', *map(Path, results),
             *sorted(QUERY.glob('*.rq')), *sorted(QUERY.glob('*.ttl'))]
    bindings = {str(p): digest((ROOT / p).read_bytes()) for p in paths}
    nodes, relations = [], []

    def node(name, role, title, **props):
        base = {'name': title, 'description': props.pop('description', title), 'standard_graph_role': role,
                'authority_class': 'SECONDARY_AI', 'status': 'SOURCE_BOUND_REVIEW',
                'claim_boundary': 'SOURCE_CLAIMS_AND_HSWM_MAPPING_NOT_TRANSFERRED_PROOF',
                'projection_nonclaim': 'LOCAL_RESEARCH_GRAPH_NOT_CANONICAL_STATE_NOT_EFFICACY',
                'source_path': str(DOC), 'source_sha256': bindings[str(DOC)],
                'source_binding_role': 'LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT'}
        nodes.append({'uid': uid(name), 'labels': ['AbstractNode'] if name == 'root' else ['Concept'], 'properties': {**base, **props}})
        return uid(name)

    def edge(a, b, kind, scope):
        relations.append({'from_uid': a, 'to_uid': b, 'type': kind, 'scope': scope, 'authority_class': 'SECONDARY_AI', 'status': 'PROPOSED'})

    root = node('root', 'AA_ROOT', 'HSWM에 바로 쓸 수 있는 추상대수 도구와 근거',
                description='HSWM 적용 지점마다 쓸 수 있는 대수 구조·고정 커밋 코드·논문 근거·실험 결과를 묶는다.',
                efficacy_status='NOT_ASSESSED_BY_THIS_GRAPH', publication_status='REPOSITORY_LOCAL',
                search_scope=catalog['selection_contract']['coverage'])
    user = node('user', 'AA_USER_SOURCE', 'HSWM과 추상대수학의 연결 및 수집·그래프화 요청',
                authority_class='USER_PRIMARY', actor='user', exact_user_text=(ROOT / USER).read_text(encoding='utf-8').rstrip('\n'),
                claim_boundary='EXACT_USER_STATEMENT', source_path=str(USER), source_sha256=bindings[str(USER)],
                status='USER_WORDS_WITH_ATTRIBUTED_METADATA')
    del nodes[-1]['properties']['source_binding_role']
    edge(root, user, 'HAS_SOURCE', 'USER_REQUEST')
    for axis, req in catalog['requirements'].items():
        edge(root, node('axis-' + axis, 'AA_AXIS', req['name'], axis_id=axis, question=req['question']), 'HAS_CONCEPT', 'AXIS_MEMBERSHIP')
    captures = {r['id']: r for r in lock['sources']}
    for item in catalog['sources']:
        sid, m, c = item['id'], item['metadata'], captures[item['id']]
        s = node('source-' + sid, 'AA_SOURCE', m['title'], source_id=sid, resource_kind=m['resource_kind'], version=m['version'],
                 url=item['url'], canonical_url=m['canonical_url'], axis_id=m['axis'], source_authority='EXTERNAL_PRIMARY',
                 capture_status=c['content_status'], external_sha256=c['sha256'], byte_length=c['byte_length'],
                 local_path=c['local_path'], version_check=c['version_check'], commit=m.get('commit', ''),
                 selected_file=m.get('selected_file', ''), license_reported=m.get('license_reported', ''),
                 authors=m.get('authors', m.get('repository', '')), review_status=m['review_status'],
                 **({'year': m['year'], 'pages': c['pages']} if m['resource_kind'] == 'PAPER' else {}))
        edge(root, s, 'HAS_SOURCE', 'REVIEWED_RESOURCE')
        if m['resource_kind'] == 'CODE_FILE':
            edge(s, uid('source-' + m['parent_source']), 'REFERENCES', 'EXACT_ARCHIVE_MEMBER')
        elif m['resource_kind'] == 'CODE_ARCHIVE':
            edge(s, uid('axis-' + m['axis']), 'REFERENCES', 'IMPLEMENTATION_CANDIDATE')
        else:
            cl = node('claim-' + sid, 'AA_CLAIM', m['claim'], source_id=sid, axis_id=m['axis'], evidence_kind=m['evidence_kind'],
                      condition=m['condition'], limitation=m['limitation'],
                      attribution='SOURCE_AUTHORS_REVIEWER_PARAPHRASE', applicability='HSWM_APPLICATION_PROPOSED_NOT_TRANSFERRED_PROOF')
            edge(root, cl, 'HAS_CONCEPT', 'CLAIM_MEMBERSHIP')
            edge(cl, s, 'REFERENCES', 'CLAIM_SOURCE')
            edge(cl, uid('axis-' + m['axis']), 'REFERENCES', 'CLAIM_AXIS')
    for site in uses['sites']:
        s = node('site-' + site['id'], 'AA_SITE', site['name'], site_id=site['id'], target_path=site['path'], symbol=site['symbol'],
                 target_content_sha256=site['content_sha256'] or '', target_commit_status=site['commit_status'],
                 status_claim='SITE_LOCATED_NOT_MODIFIED_BY_THIS_GRAPH')
        edge(root, s, 'HAS_CONCEPT', 'SITE_MEMBERSHIP')
        edge(s, site['anchor'], 'REFERENCES', 'HSWM_TARGET_ANCHOR')
    for e in uses['experiments']:
        rp = e['result_path']
        x = node('experiment-' + e['id'], 'AA_EXPERIMENT', e['name'], experiment_id=e['id'], execution_status=e['status'],
                 model_calls=e['model_calls'], result=e['result'], result_path=rp or '', result_sha256=bindings[rp] if rp else '',
                 document=e['document'])
        edge(root, x, 'HAS_CONCEPT', 'EXPERIMENT_MEMBERSHIP')
    for u in uses['uses']:
        n = node('use-' + u['id'], 'AA_USE', u['name'], use_id=u['id'], axis_id=u['axis'], site_id=u['site'],
                 use_status=u['status'], priority=u['priority'], action=u['action'], api=u['api'], effect=u['effect'],
                 applicability='HSWM_CHANGE_PROPOSED_NOT_APPLIED')
        edge(root, n, 'HAS_CONCEPT', 'USE_MEMBERSHIP')
        edge(n, uid('axis-' + u['axis']), 'REFERENCES', 'USE_AXIS')
        edge(n, uid('site-' + u['site']), 'REFERENCES', 'APPLIES_TO')
        for k in u['code']:
            edge(n, uid('source-' + k), 'REFERENCES', 'IMPLEMENTED_BY')
        for p in u['papers']:
            edge(n, uid('source-' + p), 'REFERENCES', 'GROUNDED_IN')
        for x in u['experiments']:
            edge(n, uid('experiment-' + x), 'REFERENCES', 'TESTED_BY')
    for q in catalog['searches']:
        sq = node('search-' + q['id'], 'AA_SEARCH', q['query'], search_id=q['id'], searched_on=q['searched_on'], origin=q['origin'])
        edge(root, sq, 'HAS_CONCEPT', 'SEARCH_RECORD')
        for sid in q['selected_sources']:
            edge(sq, uid('source-' + sid), 'REFERENCES', 'SEARCH_SELECTION')
    anchors = [{'uid': s['anchor'], 'name': f"HSWM 대상 {s['anchor'].rsplit('target-', 1)[1]}", 'required_labels': ['Concept']}
               for s in uses['sites']]
    return {'schema_version': 'hswm-abstract-algebra/v1', 'bundle_uid': ROOT_UID, 'status': 'SOURCE_BOUND_REVIEW_WITH_MEASURED_USES',
            'nonclaim': 'NOT_CANON_NOT_RUNTIME_CHANGE_NOT_HSWM_EFFICACY',
            'authority_boundary': 'User words are USER_PRIMARY; source claims, reviewer mappings, measured results and proposals remain distinct.',
            'source_accessed_on': '2026-12-03',
            'artifact_bindings': [{'path': p, 'sha256': h} for p, h in sorted(bindings.items())],
            'expected_counts': {'nodes': len(nodes), 'anchors': len(anchors), 'relations': len(relations)},
            'anchors': anchors, 'nodes': nodes, 'relations': relations}


def make_shapes() -> bytes:
    catalog, lock, uses, _ = inputs()
    papers = [s for s in catalog['sources'] if s['metadata']['resource_kind'] == 'PAPER']
    n = {'sources': len(catalog['sources']), 'axes': len(catalog['requirements']), 'claims': len(papers),
         'sites': len(uses['sites']), 'uses': len(uses['uses']), 'experiments': len(uses['experiments']), 'searches': len(catalog['searches'])}
    concepts = n['axes'] + n['claims'] + n['sites'] + n['uses'] + n['experiments'] + n['searches']
    roles = ' '.join(lit(r) for r in ROLES)
    axes = ' '.join(lit(a) for a in catalog['requirements'])
    L = [
        '@prefix kb: <https://hswm.invalid/kg-bundle-rdf/v1/> .',
        '@prefix p: <https://hswm.invalid/kg-bundle-rdf/v1/prop/> .',
        '@prefix r: <https://hswm.invalid/kg-bundle-rdf/v1/rel/> .',
        '@prefix role: <https://hswm.invalid/kg-bundle-rdf/v1/role/> .',
        '@prefix sh: <http://www.w3.org/ns/shacl#> .',
        '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
        '@prefix h: <https://hswm.invalid/abstract-algebra/v1/> .',
        '',
        '# Generated by _research/abstract_algebra_v1/graph.py shapes; edit the generator.',
        'h:Owned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:property [ sh:path p:authority_class ; sh:in ("SECONDARY_AI" "USER_PRIMARY") ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:name ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:string ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:source_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        f' sh:property [ sh:path p:standard_graph_role ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({roles}) ] .',
        'h:AiOwned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:standard_graph_role ; sh:hasValue "AA_USER_SOURCE" ] ; sh:property [ sh:path p:authority_class ; sh:hasValue "USER_PRIMARY" ] ]',
        '  [ sh:property [ sh:path p:authority_class ; sh:hasValue "SECONDARY_AI" ] ;',
        '    sh:property [ sh:path p:source_binding_role ; sh:hasValue "LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT" ; sh:minCount 1 ; sh:maxCount 1 ] ]',
        ' ) .',
        '',
        'h:Root a sh:NodeShape ; sh:targetClass role:AA_ROOT ;',
        ' sh:property [ sh:path p:efficacy_status ; sh:hasValue "NOT_ASSESSED_BY_THIS_GRAPH" ; sh:maxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_SOURCE ; sh:minCount {n["sources"] + 1} ; sh:maxCount {n["sources"] + 1} ] ;',
        f' sh:property [ sh:path r:HAS_SOURCE ; sh:qualifiedValueShape [ sh:class role:AA_SOURCE ] ; sh:qualifiedMinCount {n["sources"]} ; sh:qualifiedMaxCount {n["sources"]} ] ;',
        ' sh:property [ sh:path r:HAS_SOURCE ; sh:qualifiedValueShape [ sh:class role:AA_USER_SOURCE ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:minCount {concepts} ; sh:maxCount {concepts} ] ;',
    ]
    for role, key in (('AA_AXIS', 'axes'), ('AA_CLAIM', 'claims'), ('AA_SITE', 'sites'), ('AA_USE', 'uses'),
                      ('AA_EXPERIMENT', 'experiments'), ('AA_SEARCH', 'searches')):
        L.append(f' sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:{role} ] ; sh:qualifiedMinCount {n[key]} ; sh:qualifiedMaxCount {n[key]} ] ;')
    L[-1] = L[-1][:-2] + ' .'
    L += [
        'h:User a sh:NodeShape ; sh:targetClass role:AA_USER_SOURCE ;',
        ' sh:property [ sh:path p:actor ; sh:hasValue "user" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:exact_user_text ; sh:datatype xsd:string ; sh:minCount 1 ; sh:maxCount 1 ] .',
        'h:Axis a sh:NodeShape ; sh:targetClass role:AA_AXIS ;',
        f' sh:property [ sh:path p:axis_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({axes}) ] ;',
        ' sh:property [ sh:path p:question ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] .',
        'h:Source a sh:NodeShape ; sh:targetClass role:AA_SOURCE ;',
        ' sh:property [ sh:path p:source_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^(P[1-9][0-9]*|K[1-9][0-9]*(-file)?)$" ] ;',
        ' sh:property [ sh:path p:resource_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("PAPER" "CODE_ARCHIVE" "CODE_FILE") ] ;',
        ' sh:property [ sh:path p:source_authority ; sh:hasValue "EXTERNAL_PRIMARY" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:url ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^https://" ] ;',
        ' sh:property [ sh:path p:capture_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("VALID_PDF" "SOURCE_ARCHIVE_AND_SELECTED_FILE_MATCH" "PINNED_SOURCE_FILE") ] ;',
        ' sh:property [ sh:path p:external_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        ' sh:property [ sh:path p:byte_length ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ;',
        f' sh:property [ sh:path p:local_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^\\\\.hswm-local/abstract-algebra-20261203/library/" ] ;',
        f' sh:property [ sh:path p:axis_id ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({axes}) ] .',
        'h:Claim a sh:NodeShape ; sh:targetClass role:AA_CLAIM ;',
        f' sh:property [ sh:path p:evidence_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({" ".join(lit(k) for k in KINDS)}) ] ;',
        ' sh:property [ sh:path p:condition ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:limitation ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:applicability ; sh:hasValue "HSWM_APPLICATION_PROPOSED_NOT_TRANSFERRED_PROOF" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:minCount 2 ; sh:maxCount 2 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_SOURCE ; sh:property [ sh:path p:resource_kind ; sh:hasValue "PAPER" ] ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_AXIS ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] .',
        'h:Site a sh:NodeShape ; sh:targetClass role:AA_SITE ;',
        ' sh:property [ sh:path p:target_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:target_commit_status ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:class kb:Anchor ; sh:minCount 1 ; sh:maxCount 1 ] .',
        'h:Experiment a sh:NodeShape ; sh:targetClass role:AA_EXPERIMENT ;',
        ' sh:property [ sh:path p:execution_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("RUN" "NOT_RUN") ] ;',
        ' sh:property [ sh:path p:model_calls ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 0 ] ;',
        ' sh:property [ sh:path p:result ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:execution_status ; sh:hasValue "RUN" ] ; sh:property [ sh:path p:result_sha256 ; sh:pattern "^[a-f0-9]{64}$" ] ]',
        '  [ sh:property [ sh:path p:execution_status ; sh:hasValue "NOT_RUN" ] ; sh:property [ sh:path p:result_sha256 ; sh:hasValue "" ] ]',
        ' ) .',
        'h:Use a sh:NodeShape ; sh:targetClass role:AA_USE ;',
        ' sh:property [ sh:path p:use_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("MEASURED" "PROPOSED") ] ;',
        ' sh:property [ sh:path p:priority ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ;',
        ' sh:property [ sh:path p:action ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:applicability ; sh:hasValue "HSWM_CHANGE_PROPOSED_NOT_APPLIED" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_SITE ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_AXIS ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_SOURCE ; sh:property [ sh:path p:resource_kind ; sh:hasValue "PAPER" ] ] ; sh:qualifiedMinCount 1 ] ;',
        # A measured use must be tested by an experiment that actually ran.
        ' sh:or (',
        '  [ sh:property [ sh:path p:use_status ; sh:hasValue "PROPOSED" ] ]',
        '  [ sh:property [ sh:path p:use_status ; sh:hasValue "MEASURED" ] ;',
        '    sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:AA_EXPERIMENT ; sh:property [ sh:path p:execution_status ; sh:hasValue "RUN" ] ] ; sh:qualifiedMinCount 1 ] ]',
        ' ) .',
        'h:Search a sh:NodeShape ; sh:targetClass role:AA_SEARCH ;',
        ' sh:property [ sh:path p:origin ; sh:hasValue "CURRENT_TURN_SEARCH" ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:class role:AA_SOURCE ; sh:minCount 1 ] .',
        '',
        'h:Edge a sh:NodeShape ; sh:targetClass kb:Relation ;',
        ' sh:property [ sh:path kb:authorityClass ; sh:hasValue "SECONDARY_AI" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path kb:status ; sh:hasValue "PROPOSED" ; sh:maxCount 1 ] ;',
        ' sh:or (',
    ]
    for kind, scope, start, end in EDGES:
        clause = (f'  [ sh:property [ sh:path kb:relationType ; sh:hasValue "{kind}" ] ; sh:property [ sh:path kb:scope ; sh:hasValue "{scope}" ] ;'
                  f' sh:property [ sh:path kb:from ; sh:class role:{start} ] ; sh:property [ sh:path kb:to ; sh:class {"role:" + end if end else "kb:Anchor"} ] ]')
        L.append(clause)
    L += [' ) .', '', '# Exact bindings: each use to its site, code, papers and experiments; each source to its captured digest.']
    for u in uses['uses']:
        targets = [uid('site-' + u['site']), uid('axis-' + u['axis'])] + [uid('source-' + k) for k in u['code'] + u['papers']] + \
                  [uid('experiment-' + x) for x in u['experiments']]
        L.append(f'h:{u["id"]} a sh:NodeShape ; sh:targetNode {iri(uid("use-" + u["id"]))} ;')
        L.append(f' sh:property [ sh:path r:REFERENCES ; sh:minCount {len(targets)} ; sh:maxCount {len(targets)} ] ;')
        L.append(' ;\n'.join(f' sh:property [ sh:path r:REFERENCES ; sh:hasValue {iri(t)} ]' for t in targets) + ' .')
    for s in uses['sites']:
        L.append(f'h:{s["id"]} a sh:NodeShape ; sh:targetNode {iri(uid("site-" + s["id"]))} ; sh:property [ sh:path r:REFERENCES ; sh:hasValue {iri(s["anchor"])} ] .')
    captures = {r['id']: r for r in lock['sources']}
    for item in catalog['sources']:
        sid = item['id']
        L.append(f'h:Pin{sid.replace("-", "_")} a sh:NodeShape ; sh:targetNode {iri(uid("source-" + sid))} ;'
                 f' sh:property [ sh:path p:url ; sh:hasValue {lit(item["url"])} ] ;'
                 f' sh:property [ sh:path p:external_sha256 ; sh:hasValue {lit(captures[sid]["sha256"])} ] .')
    return ('\n'.join(L) + '\n').encode()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('action', choices=['shapes', 'build'])
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    if a.action == 'shapes':
        data = make_shapes()
        if a.check:
            if (ROOT / SHAPES).read_bytes() != data:
                raise SystemExit('shapes differ from their generator inputs')
        else:
            write_bytes(ROOT / SHAPES, data)
        print(json.dumps({'status': 'SHAPES_CHECKED' if a.check else 'SHAPES_BUILT', 'bytes': len(data)}))
    else:
        bundle = make_bundle()
        if a.check:
            if load(BUNDLE) != bundle:
                raise SystemExit('graph differs from its bound inputs')
        else:
            write_bytes(ROOT / BUNDLE, (json.dumps(bundle, ensure_ascii=False, indent=2) + '\n').encode())
        print(json.dumps({'status': 'GRAPH_CHECKED' if a.check else 'GRAPH_BUILT', **bundle['expected_counts']}))


if __name__ == '__main__':
    main()
