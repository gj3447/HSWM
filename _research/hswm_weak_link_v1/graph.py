#!/usr/bin/env python3
"""Build the HSWM weak-link graph: stage → weakness → evidence → cause → remedy → acceptance.

  shapes [--check]   ontology/queries/hswm_weak_link_2026-12-03/shapes.ttl
  build  [--check]   ontology/development/HSWM_WEAK_LINK_2026-12-03.v1.json
  probe  [--check]   _research/hswm_weak_link_v1/remaining.result.v1.json: observes now, for every unfinished step, whether
                     its wait condition holds (git state of the files another session holds, a live approval naming the
                     step, recorded user words). --check reports a step whose observed state changed since the snapshot.

Competency questions (queries in the same folder):
  weaknesses.rq  Which weakness sits at which stage, how severe, with how much evidence and which remedies?
  chain.rq       For each weakness: its causes (supported or hypothesis) and remedies with status.
  evidence.rq    Each measurement with its value and the digest of the result bytes it came from.
  plan.rq        Remedies in order with dependencies, owner, acceptance criterion and required authority.
  flow.rq        Pipeline stages, what feeds what, and their anchors into the existing graphs.
  causal.rq      Each failed acceptance: the causal links into it and one step upstream, with status, test, evidence and the remedies of each cause.
  unblock.rq     Each blocker with what it blocks, and the ordered steps that resolve it: who runs them, state and result bytes.
  remaining.rq   Each unfinished step: what it waits for, who decides, whether the condition held at the snapshot,
                 what it does next, and which remedy, acceptance and hypothesis it would settle.
  hypotheses.rq  Each causal hypothesis with the step that would test it, or the recorded reason it is untested.
  identity.rq    The user's words.

Input is the authored weak-link.v1.json plus the result files it cites. No network, no model call.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = Path('_research/hswm_weak_link_v1')
DATA, DOC = FOLDER / 'weak-link.v1.json', FOLDER / 'README.md'
USER = Path('docs/canon/sources/USER_PRIMARY_HSWM_WEAK_LINK_2026-12-03.txt')
QUERY = Path('ontology/queries/hswm_weak_link_2026-12-03')
SHAPES = QUERY / 'shapes.ttl'
BUNDLE = Path('ontology/development/HSWM_WEAK_LINK_2026-12-03.v1.json')
PROBE = FOLDER / 'remaining.result.v1.json'
APPROVALS = Path('.hswm-local/approvals')
WAIT_KINDS = ('OTHER_SESSION_COMMIT', 'OWNER_APPROVAL', 'USER_DECISION')
PREFIX = 'sym:Concept:hswm-weak-link-20261203-'
ROOT_UID = 'sym:AbstractNode:hswm-weak-link-20261203'
ROLES = ('WL_ROOT', 'WL_USER_SOURCE', 'WL_STAGE', 'WL_WEAKNESS', 'WL_EVIDENCE', 'WL_CAUSE', 'WL_REMEDY', 'WL_ACCEPTANCE',
         'WL_BLOCKER', 'WL_STEP', 'WL_CAUSAL_LINK')
MEMBERS = {'WL_STAGE': 'stages', 'WL_WEAKNESS': 'weaknesses', 'WL_EVIDENCE': 'evidence', 'WL_CAUSE': 'causes',
           'WL_REMEDY': 'remedies', 'WL_ACCEPTANCE': 'acceptance', 'WL_BLOCKER': 'blockers', 'WL_STEP': 'steps',
           'WL_CAUSAL_LINK': 'causal_links'}
EDGES = [
    ('HAS_SOURCE', 'USER_REQUEST', 'WL_ROOT', 'WL_USER_SOURCE'),
    *[('HAS_CONCEPT', role + '_MEMBERSHIP', 'WL_ROOT', role) for role in MEMBERS],
    ('REFERENCES', 'FEEDS_INTO', 'WL_STAGE', 'WL_STAGE'),
    ('REFERENCES', 'STAGE_SITE_ANCHOR', 'WL_STAGE', None),
    ('REFERENCES', 'WEAKNESS_AT', 'WL_WEAKNESS', 'WL_STAGE'),
    ('REFERENCES', 'EVIDENCED_BY', 'WL_WEAKNESS', 'WL_EVIDENCE'),
    ('REFERENCES', 'CAUSED_BY', 'WL_WEAKNESS', 'WL_CAUSE'),
    ('REFERENCES', 'REMEDIED_BY', 'WL_WEAKNESS', 'WL_REMEDY'),
    ('REFERENCES', 'CAUSE_EVIDENCE', 'WL_CAUSE', 'WL_EVIDENCE'),
    ('REFERENCES', 'EVIDENCE_EXPERIMENT_ANCHOR', 'WL_EVIDENCE', None),
    ('REFERENCES', 'REMEDY_EVIDENCE', 'WL_REMEDY', 'WL_EVIDENCE'),
    ('REFERENCES', 'REMEDY_DEPENDS_ON', 'WL_REMEDY', 'WL_REMEDY'),
    ('REFERENCES', 'REMEDY_USE_ANCHOR', 'WL_REMEDY', None),
    ('REFERENCES', 'ACCEPTED_BY', 'WL_REMEDY', 'WL_ACCEPTANCE'),
    ('REFERENCES', 'BLOCKS', 'WL_BLOCKER', 'WL_REMEDY'),
    ('REFERENCES', 'RESOLVED_BY', 'WL_BLOCKER', 'WL_STEP'),
    ('REFERENCES', 'STEP_DEPENDS_ON', 'WL_STEP', 'WL_STEP'),
    ('REFERENCES', 'STEP_ADVANCES', 'WL_STEP', 'WL_REMEDY'),
    ('REFERENCES', 'STEP_TESTS', 'WL_STEP', 'WL_CAUSE'),
    # A causal claim is a node (n-ary relation pattern) so that its status, test and evidence are first-class.
    ('HAS_CAUSE', 'LINK_CAUSE', 'WL_CAUSAL_LINK', 'WL_CAUSE'),
    ('HAS_EFFECT', 'LINK_EFFECT_CAUSE', 'WL_CAUSAL_LINK', 'WL_CAUSE'),
    ('HAS_EFFECT', 'LINK_EFFECT_ACCEPTANCE', 'WL_CAUSAL_LINK', 'WL_ACCEPTANCE'),
    ('DERIVED_FROM', 'LINK_EVIDENCE', 'WL_CAUSAL_LINK', 'WL_EVIDENCE'),
    ('ADDRESSED_BY', 'CAUSE_REMEDY', 'WL_CAUSE', 'WL_REMEDY'),
]


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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


def data() -> dict:
    return json.loads((ROOT / DATA).read_bytes())


def wait_properties(step: dict, seen: dict | None) -> dict:
    w = step['wait']
    if w is None:
        return {'wait_kind': '', 'wait_condition': '', 'decider': '', 'next_action': '', 'probe_state': '', 'ready': '',
                'observed_at': ''}
    if seen is None:
        raise SystemExit(f'{step["id"]} waits but has no probe observation; run graph.py probe')
    return {'wait_kind': w['kind'], 'wait_condition': w['condition'], 'decider': w['decider'], 'next_action': w['next_action'],
            'probe_state': seen['state'], 'ready': 'true' if seen['ready'] else 'false', 'observed_at': seen['observed_at']}


def primary_checkout() -> Path:
    entries = subprocess.check_output(['git', '-C', str(ROOT), 'worktree', 'list', '--porcelain', '-z'])
    first = entries.split(b'\0', 1)[0]
    if not first.startswith(b'worktree '):
        raise ValueError('cannot locate primary HSWM checkout')
    return Path(os.fsdecode(first.removeprefix(b'worktree ')))


def git_clean(hswm: Path, repository: str, paths: list[str]) -> tuple[bool, str]:
    repo = hswm if repository == 'HSWM' else hswm.parent / repository
    run = lambda *a: subprocess.run(['git', '-C', str(repo), *a, '--', *paths], capture_output=True, text=True, check=True).stdout
    tracked, dirty = len(run('ls-files').splitlines()), len(run('status', '--porcelain', '--untracked-files=all').splitlines())
    return tracked > 0 and dirty == 0, f'{repository}: tracked {tracked}, uncommitted or untracked {dirty}'


def live_approval(hswm: Path, key: str, now: datetime) -> tuple[bool, str]:
    names = []
    for f in sorted((hswm / APPROVALS).glob('*.json')):
        a = json.loads(f.read_bytes())
        if key in a.get('perExperimentCaps', {}) and datetime.fromisoformat(a['expiresAt'].replace('Z', '+00:00')) > now:
            names.append(f.name)
    return bool(names), f'live approvals naming {key}: {", ".join(names) or "none"}'


def observe() -> dict:
    d, now = data(), datetime.now(timezone.utc).replace(microsecond=0)
    state = {k['id']: k['state'] for k in d['steps']}
    steps = []
    hswm = primary_checkout()
    for k in d['steps']:
        if k['wait'] is None:
            continue
        probe = k['wait']['probe']
        if probe['type'] == 'git_clean':
            met, detail = git_clean(hswm, probe['repository'], probe['paths'])
        elif probe['type'] == 'approval':
            met, detail = live_approval(hswm, probe['key'], now)
        else:
            met, detail = bool(k['approval']), 'user words recorded' if k['approval'] else 'no user decision recorded'
        deps = all(state[x] == 'DONE' for x in k['depends_on'])
        steps.append({'step': k['id'], 'probe': probe['type'], 'state': 'MET' if met else 'UNMET', 'detail': detail,
                      'dependencies_done': deps, 'ready': met and deps, 'observed_at': now.isoformat().replace('+00:00', 'Z')})
    return {'schema': 'hswm-weak-link-remaining-probe/v1', 'nonclaim': 'SNAPSHOT_OF_LOCAL_STATE_NOT_A_GUARANTEE', 'steps': steps}


def make_bundle() -> dict:
    d = data()
    results = sorted({e['result_path'] for e in d['evidence']} | {a['result_path'] for a in d['acceptance'] if a['result_path']}
                     | {r['implementation_path'] for r in d['remedies'] if r['implementation_path']}
                     | {k['result_path'] for k in d['steps'] if k['result_path']})
    paths = [DATA, DOC, USER, FOLDER / 'graph.py', PROBE, *map(Path, results), *sorted(QUERY.glob('*.rq')), *sorted(QUERY.glob('*.ttl'))]
    bindings = {str(p): digest((ROOT / p).read_bytes()) for p in paths}
    nodes, relations, anchors = [], [], {}
    observed = {s['step']: s for s in json.loads((ROOT / PROBE).read_bytes())['steps']}

    def node(name, role, title, **props):
        base = {'name': title, 'description': props.pop('description', title), 'standard_graph_role': role,
                'authority_class': 'SECONDARY_AI', 'status': 'SOURCE_BOUND_REVIEW',
                'claim_boundary': 'MEASURED_DIAGNOSIS_AND_PROPOSED_REMEDY_NOT_HSWM_EFFICACY',
                'projection_nonclaim': 'LOCAL_RESEARCH_GRAPH_NOT_CANONICAL_STATE_NOT_RUNTIME_CHANGE',
                'source_path': str(DOC), 'source_sha256': bindings[str(DOC)],
                'source_binding_role': 'LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT'}
        nodes.append({'uid': uid(name), 'labels': ['AbstractNode'] if name == 'root' else ['Concept'], 'properties': {**base, **props}})
        return uid(name)

    def edge(a, b, scope, kind='REFERENCES'):
        relations.append({'from_uid': a, 'to_uid': b, 'type': kind, 'scope': scope, 'authority_class': 'SECONDARY_AI', 'status': 'PROPOSED'})

    def anchor(target, entry):
        anchors[target] = entry

    root = node('root', 'WL_ROOT', 'HSWM의 약한 고리: LLM 출력이 학습 가능한 예측이 되기까지',
                description=d['question'], efficacy_status='NOT_ASSESSED_BY_THIS_GRAPH', publication_status='REPOSITORY_LOCAL')
    user = node('user', 'WL_USER_SOURCE', '약한 쪽을 표준 그래프로 구축해 달라는 요청', authority_class='USER_PRIMARY', actor='user',
                exact_user_text=(ROOT / USER).read_text(encoding='utf-8').rstrip('\n'), claim_boundary='EXACT_USER_STATEMENT',
                source_path=str(USER), source_sha256=bindings[str(USER)], status='USER_WORDS_WITH_ATTRIBUTED_METADATA')
    del nodes[-1]['properties']['source_binding_role']
    edge(root, user, 'USER_REQUEST', 'HAS_SOURCE')
    for s in d['stages']:
        edge(root, node('stage-' + s['id'], 'WL_STAGE', s['name'], stage_id=s['id']), 'WL_STAGE_MEMBERSHIP', 'HAS_CONCEPT')
    for s in d['stages']:
        for t in s['feeds']:
            edge(uid('stage-' + s['id']), uid('stage-' + t), 'FEEDS_INTO')
        edge(uid('stage-' + s['id']), s['anchor'], 'STAGE_SITE_ANCHOR')
        anchor(s['anchor'], s['anchor_entry'])
    for e in d['evidence']:
        n = node('evidence-' + e['id'], 'WL_EVIDENCE', e['name'], evidence_id=e['id'], metric=e['metric'], value=e['value'],
                 model_calls=e['model_calls'], result_path=e['result_path'], result_sha256=bindings[e['result_path']],
                 evidence_status='MEASURED')
        edge(root, n, 'WL_EVIDENCE_MEMBERSHIP', 'HAS_CONCEPT')
        if e['anchor']:
            edge(n, e['anchor'], 'EVIDENCE_EXPERIMENT_ANCHOR')
            anchor(e['anchor'], 'abstract-algebra')
    for c in d['causes']:
        n = node('cause-' + c['id'], 'WL_CAUSE', c['statement'], cause_id=c['id'], cause_status=c['status'],
                 untested_reason=c['untested_reason'])
        edge(root, n, 'WL_CAUSE_MEMBERSHIP', 'HAS_CONCEPT')
        for e in c['evidence']:
            edge(n, uid('evidence-' + e), 'CAUSE_EVIDENCE')
    acceptance = {a['remedy']: a for a in d['acceptance']}
    for a in d['acceptance']:
        edge(root, node('acceptance-' + a['id'], 'WL_ACCEPTANCE', a['criterion'], acceptance_id=a['id'], remedy_id=a['remedy'],
                        execution_status=a['status'], required_authority=a['authority'], result_path=a['result_path'] or '',
                        result_sha256=bindings[a['result_path']] if a['result_path'] else ''), 'WL_ACCEPTANCE_MEMBERSHIP', 'HAS_CONCEPT')
    for r in d['remedies']:
        n = node('remedy-' + r['id'], 'WL_REMEDY', r['name'], remedy_id=r['id'], remedy_order=r['order'], remedy_status=r['status'],
                 owner_repository=r['owner'], action=r['action'], implementation_state=r['implementation_state'],
                 implementation_path=r['implementation_path'] or '',
                 implementation_sha256=bindings[r['implementation_path']] if r['implementation_path'] else '', blocker=r['blocker'])
        edge(root, n, 'WL_REMEDY_MEMBERSHIP', 'HAS_CONCEPT')
        for e in r['evidence']:
            edge(n, uid('evidence-' + e), 'REMEDY_EVIDENCE')
        for dep in r['depends_on']:
            edge(n, uid('remedy-' + dep), 'REMEDY_DEPENDS_ON')
        if r['use_anchor']:
            edge(n, r['use_anchor'], 'REMEDY_USE_ANCHOR')
            anchor(r['use_anchor'], 'abstract-algebra')
        edge(n, uid('acceptance-' + acceptance[r['id']]['id']), 'ACCEPTED_BY')
    for c in d['causes']:
        for r in c['remedies']:
            edge(uid('cause-' + c['id']), uid('remedy-' + r), 'CAUSE_REMEDY', 'ADDRESSED_BY')
    for w in d['weaknesses']:
        n = node('weakness-' + w['id'], 'WL_WEAKNESS', w['name'], weakness_id=w['id'], severity=w['severity'])
        edge(root, n, 'WL_WEAKNESS_MEMBERSHIP', 'HAS_CONCEPT')
        edge(n, uid('stage-' + w['stage']), 'WEAKNESS_AT')
        for e in w['evidence']:
            edge(n, uid('evidence-' + e), 'EVIDENCED_BY')
        for c in w['causes']:
            edge(n, uid('cause-' + c), 'CAUSED_BY')
        for r in w['remedies']:
            edge(n, uid('remedy-' + r), 'REMEDIED_BY')
    for l in d['causal_links']:
        (kind, target), = l['effect'].items()
        n = node('link-' + l['id'], 'WL_CAUSAL_LINK', l['mechanism'], link_id=l['id'], link_status=l['status'], test_kind=l['test'],
                 cause_id=l['cause'], effect_id=target)
        edge(root, n, 'WL_CAUSAL_LINK_MEMBERSHIP', 'HAS_CONCEPT')
        edge(n, uid('cause-' + l['cause']), 'LINK_CAUSE', 'HAS_CAUSE')
        edge(n, uid(kind + '-' + target), 'LINK_EFFECT_' + kind.upper(), 'HAS_EFFECT')
        for e in l['evidence']:
            edge(n, uid('evidence-' + e), 'LINK_EVIDENCE', 'DERIVED_FROM')
    for b in d['blockers']:
        n = node('blocker-' + b['id'], 'WL_BLOCKER', b['name'], blocker_id=b['id'], blocker_kind=b['kind'], blocker_state=b['state'],
                 detail=b['detail'], resolution=b['resolution'], impact=b.get('impact', ' '.join(b['blocks'])))
        edge(root, n, 'WL_BLOCKER_MEMBERSHIP', 'HAS_CONCEPT')
        for r in b['blocks']:
            edge(n, uid('remedy-' + r), 'BLOCKS')
    for k in d['steps']:
        n = node('step-' + k['id'], 'WL_STEP', k['name'], step_id=k['id'], step_order=k['order'], executor=k['executor'],
                 step_state=k['state'], repository=k['repository'], targets=' '.join(k['targets']), done_when=k['done_when'],
                 result_path=k['result_path'] or '', result_sha256=bindings[k['result_path']] if k['result_path'] else '',
                 approval_user_words=k['approval'], **wait_properties(k, observed.get(k['id'])))
        edge(root, n, 'WL_STEP_MEMBERSHIP', 'HAS_CONCEPT')
        for c in k['tests']:
            edge(n, uid('cause-' + c), 'STEP_TESTS')
        for dep in k['depends_on']:
            edge(n, uid('step-' + dep), 'STEP_DEPENDS_ON')
        for r in k['advances']:
            edge(n, uid('remedy-' + r), 'STEP_ADVANCES')
    for k in d['steps']:
        for b in k['resolves']:
            edge(uid('blocker-' + b), uid('step-' + k['id']), 'RESOLVED_BY')
    anchor_list = [{'uid': a, 'name': f'{entry}: {a.rsplit("-", 2)[-2]}-{a.rsplit("-", 1)[-1]}', 'required_labels': ['Concept']}
                   for a, entry in sorted(anchors.items())]
    return {'schema_version': 'hswm-weak-link/v1', 'bundle_uid': ROOT_UID, 'status': 'MEASURED_DIAGNOSIS_WITH_PROPOSED_REMEDIES',
            'nonclaim': 'NOT_CANON_NOT_RUNTIME_CHANGE_NOT_HSWM_EFFICACY',
            'authority_boundary': 'User words are USER_PRIMARY; measurements, causal readings and remedies are AI-authored and remain distinct.',
            'source_accessed_on': d.get('updated_on', d['recorded_on']),
            'artifact_bindings': [{'path': p, 'sha256': h} for p, h in sorted(bindings.items())],
            'expected_counts': {'nodes': len(nodes), 'anchors': len(anchor_list), 'relations': len(relations)},
            'anchors': anchor_list, 'nodes': nodes, 'relations': relations}


def make_shapes() -> bytes:
    d = data()
    counts = {role: len(d[key]) for role, key in MEMBERS.items()}
    L = [
        '@prefix kb: <https://hswm.invalid/kg-bundle-rdf/v1/> .',
        '@prefix p: <https://hswm.invalid/kg-bundle-rdf/v1/prop/> .',
        '@prefix r: <https://hswm.invalid/kg-bundle-rdf/v1/rel/> .',
        '@prefix role: <https://hswm.invalid/kg-bundle-rdf/v1/role/> .',
        '@prefix sh: <http://www.w3.org/ns/shacl#> .',
        '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
        '@prefix h: <https://hswm.invalid/weak-link/v1/> .',
        '',
        '# Generated by _research/hswm_weak_link_v1/graph.py shapes; edit the generator.',
        'h:Owned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:property [ sh:path p:authority_class ; sh:in ("SECONDARY_AI" "USER_PRIMARY") ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:name ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:string ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:source_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        f' sh:property [ sh:path p:standard_graph_role ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ({" ".join(lit(r) for r in ROLES)}) ] .',
        'h:AiOwned a sh:NodeShape ; sh:targetClass kb:Node ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:standard_graph_role ; sh:hasValue "WL_USER_SOURCE" ] ; sh:property [ sh:path p:authority_class ; sh:hasValue "USER_PRIMARY" ] ]',
        '  [ sh:property [ sh:path p:authority_class ; sh:hasValue "SECONDARY_AI" ] ; sh:property [ sh:path p:source_binding_role ; sh:hasValue "LOCAL_REVIEW_METADATA_NOT_EXTERNAL_FULLTEXT" ; sh:minCount 1 ] ]',
        ' ) .',
        'h:Root a sh:NodeShape ; sh:targetClass role:WL_ROOT ;',
        ' sh:property [ sh:path p:efficacy_status ; sh:hasValue "NOT_ASSESSED_BY_THIS_GRAPH" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:HAS_SOURCE ; sh:class role:WL_USER_SOURCE ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        f' sh:property [ sh:path r:HAS_CONCEPT ; sh:minCount {sum(counts.values())} ; sh:maxCount {sum(counts.values())} ]',
    ]
    for role, n in counts.items():
        L.append(f' ; sh:property [ sh:path r:HAS_CONCEPT ; sh:qualifiedValueShape [ sh:class role:{role} ] ; sh:qualifiedMinCount {n} ; sh:qualifiedMaxCount {n} ]')
    L[-1] += ' .'
    q = lambda role, lo, hi=None, extra='': (f' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class role:{role}{extra} ] ; '
                                             f'sh:qualifiedMinCount {lo}' + (f' ; sh:qualifiedMaxCount {hi}' if hi is not None else '') + ' ]')
    L += [
        'h:User a sh:NodeShape ; sh:targetClass role:WL_USER_SOURCE ; sh:property [ sh:path p:exact_user_text ; sh:minCount 1 ; sh:maxCount 1 ] .',
        'h:Stage a sh:NodeShape ; sh:targetClass role:WL_STAGE ;',
        ' sh:property [ sh:path r:REFERENCES ; sh:qualifiedValueShape [ sh:class kb:Anchor ] ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1 ] .',
        # A weakness is located once and must have evidence, a cause and a remedy.
        'h:Weakness a sh:NodeShape ; sh:targetClass role:WL_WEAKNESS ;',
        ' sh:property [ sh:path p:severity ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("HIGH" "MEDIUM" "LOW") ] ;',
        q('WL_STAGE', 1, 1) + ' ;', q('WL_EVIDENCE', 1) + ' ;', q('WL_CAUSE', 1) + ' ;', q('WL_REMEDY', 1) + ' .',
        'h:Evidence a sh:NodeShape ; sh:targetClass role:WL_EVIDENCE ;',
        ' sh:property [ sh:path p:evidence_status ; sh:hasValue "MEASURED" ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path p:value ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:result_path ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:result_sha256 ; sh:minCount 1 ; sh:maxCount 1 ; sh:pattern "^[a-f0-9]{64}$" ] ;',
        ' sh:property [ sh:path p:model_calls ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 0 ] .',
        # Every cause, supported or hypothesis, cites at least one measurement.
        'h:Cause a sh:NodeShape ; sh:targetClass role:WL_CAUSE ;',
        ' sh:property [ sh:path p:cause_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("SUPPORTED" "HYPOTHESIS") ] ;',
        q('WL_EVIDENCE', 1) + ' .',
        # A remedy is never marked applied; a measured remedy needs evidence; every remedy has exactly one acceptance test.
        'h:Remedy a sh:NodeShape ; sh:targetClass role:WL_REMEDY ;',
        ' sh:property [ sh:path p:implementation_state ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("NOT_STARTED" "LIBRARY_ADDED" "APPLIED") ] ;',
        ' sh:property [ sh:path p:blocker ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:implementation_state ; sh:hasValue "NOT_STARTED" ] ; sh:property [ sh:path p:implementation_sha256 ; sh:hasValue "" ] ]',
        '  [ sh:property [ sh:path p:implementation_state ; sh:in ("LIBRARY_ADDED" "APPLIED") ] ; sh:property [ sh:path p:implementation_sha256 ; sh:pattern "^[a-f0-9]{64}$" ] ]',
        ' ) ;',
        ' sh:property [ sh:path p:remedy_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("MEASURED_OFFLINE" "PROPOSED") ] ;',
        ' sh:property [ sh:path p:remedy_order ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ;',
        ' sh:property [ sh:path p:owner_repository ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("HSWM" "HSWM_LIKENESS") ] ;',
        q('WL_ACCEPTANCE', 1, 1) + ' ;', q('WL_EVIDENCE', 1) + ' .',
        'h:Acceptance a sh:NodeShape ; sh:targetClass role:WL_ACCEPTANCE ;',
        ' sh:property [ sh:path p:execution_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("NOT_RUN" "OFFLINE_REPLAY_READY" "PASSED" "FAILED") ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:execution_status ; sh:in ("NOT_RUN" "OFFLINE_REPLAY_READY") ] ; sh:property [ sh:path p:result_sha256 ; sh:hasValue "" ] ]',
        '  [ sh:property [ sh:path p:execution_status ; sh:in ("PASSED" "FAILED") ] ; sh:property [ sh:path p:result_sha256 ; sh:pattern "^[a-f0-9]{64}$" ] ]',
        ' ) ;',
        ' sh:property [ sh:path p:required_authority ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("NONE" "OWNER_APPROVAL_FOR_MODEL_CALLS") ] ;',
        ' sh:property [ sh:path [ sh:inversePath r:REFERENCES ] ; sh:class role:WL_REMEDY ; sh:minCount 1 ; sh:maxCount 1 ] .',
        # A blocker says what it blocks and has a resolving step; the state is pinned below to the authored data.
        # Causal claims: one cause, one effect, at least one measurement; every cause names a remedy, and a failed
        # acceptance is explained by at least one SUPPORTED causal link.
        'h:CausalLink a sh:NodeShape ; sh:targetClass role:WL_CAUSAL_LINK ;',
        ' sh:property [ sh:path p:link_status ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("SUPPORTED" "HYPOTHESIS" "REFUTED") ] ;',
        ' sh:property [ sh:path p:test_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("INTERVENTION_REPLAY" "OBSERVATIONAL" "DESIGN_INSPECTION") ] ;',
        ' sh:property [ sh:path r:HAS_CAUSE ; sh:class role:WL_CAUSE ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path r:HAS_EFFECT ; sh:minCount 1 ; sh:maxCount 1 ; sh:or ( [ sh:class role:WL_CAUSE ] [ sh:class role:WL_ACCEPTANCE ] ) ] ;',
        ' sh:property [ sh:path r:DERIVED_FROM ; sh:class role:WL_EVIDENCE ; sh:minCount 1 ] .',
        # A hypothesis is either tested by a planned step or carries the recorded reason it is not.
        'h:HypothesisTested a sh:NodeShape ; sh:targetClass role:WL_CAUSE ;',
        ' sh:property [ sh:path p:untested_reason ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:or ( [ sh:property [ sh:path p:cause_status ; sh:hasValue "SUPPORTED" ] ]',
        '  [ sh:property [ sh:path [ sh:inversePath r:REFERENCES ] ; sh:qualifiedValueShape [ sh:class role:WL_STEP ] ; sh:qualifiedMinCount 1 ] ]',
        '  [ sh:property [ sh:path p:untested_reason ; sh:minLength 1 ] ] ) .',
        'h:CauseRemedy a sh:NodeShape ; sh:targetClass role:WL_CAUSE ; sh:property [ sh:path r:ADDRESSED_BY ; sh:class role:WL_REMEDY ; sh:minCount 1 ] .',
        'h:FailureExplained a sh:NodeShape ; sh:targetClass role:WL_ACCEPTANCE ;',
        ' sh:or ( [ sh:property [ sh:path p:execution_status ; sh:in ("NOT_RUN" "OFFLINE_REPLAY_READY" "PASSED") ] ]',
        '  [ sh:property [ sh:path [ sh:inversePath r:HAS_EFFECT ] ; sh:qualifiedValueShape [ sh:class role:WL_CAUSAL_LINK ;',
        '     sh:property [ sh:path p:link_status ; sh:hasValue "SUPPORTED" ] ] ; sh:qualifiedMinCount 1 ] ] ) .',
        'h:Blocker a sh:NodeShape ; sh:targetClass role:WL_BLOCKER ;',
        ' sh:property [ sh:path p:blocker_kind ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("OTHER_SESSION_UNCOMMITTED" "OWNER_APPROVAL" "DESIGN_DECISION") ] ;',
        ' sh:property [ sh:path p:blocker_state ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("OPEN" "PARTIAL" "RESOLVED") ] ;',
        ' sh:property [ sh:path p:resolution ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:impact ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        q('WL_STEP', 1) + ' .',
        # A step is DONE only with result bytes; an approval-gated step leaves WAITING only with the user's approving words.
        'h:Step a sh:NodeShape ; sh:targetClass role:WL_STEP ;',
        ' sh:property [ sh:path p:executor ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("SELF" "OTHER_SESSION" "USER_APPROVAL") ] ;',
        ' sh:property [ sh:path p:step_state ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("READY" "WAITING" "DONE") ] ;',
        ' sh:property [ sh:path p:step_order ; sh:minCount 1 ; sh:maxCount 1 ; sh:datatype xsd:integer ; sh:minInclusive 1 ] ;',
        ' sh:property [ sh:path p:done_when ; sh:minCount 1 ; sh:maxCount 1 ; sh:minLength 1 ] ;',
        ' sh:property [ sh:path p:repository ; sh:minCount 1 ; sh:maxCount 1 ; sh:in ("HSWM" "HSWM_LIKENESS") ] ;',
        ' sh:or (',
        '  [ sh:property [ sh:path p:step_state ; sh:in ("READY" "WAITING") ] ; sh:property [ sh:path p:result_sha256 ; sh:hasValue "" ] ]',
        '  [ sh:property [ sh:path p:step_state ; sh:hasValue "DONE" ] ; sh:property [ sh:path p:result_sha256 ; sh:pattern "^[a-f0-9]{64}$" ] ]',
        ' ) ;',
        ' sh:property [ sh:path p:approval_user_words ; sh:minCount 1 ; sh:maxCount 1 ] ;',
        ' sh:or ( [ sh:property [ sh:path p:executor ; sh:in ("SELF" "OTHER_SESSION") ] ] [ sh:property [ sh:path p:step_state ; sh:hasValue "WAITING" ] ]',
        '  [ sh:property [ sh:path p:approval_user_words ; sh:minLength 1 ] ] ) ;',
        ' sh:property [ sh:path [ sh:inversePath r:REFERENCES ] ; sh:qualifiedValueShape [ sh:class role:WL_BLOCKER ] ; sh:qualifiedMinCount 1 ] .',
        # An unfinished step names what it waits for, who decides and what it does next, with an observed probe state;
        # it cannot stay WAITING when the snapshot says its condition holds and its dependencies are done.
        'h:Wait a sh:NodeShape ; sh:targetClass role:WL_STEP ;',
        *[f' sh:property [ sh:path p:{f} ; sh:minCount 1 ; sh:maxCount 1 ] ;' for f in
          ('wait_kind', 'wait_condition', 'decider', 'next_action', 'probe_state', 'ready', 'observed_at')],
        ' sh:or (',
        '  [ sh:property [ sh:path p:step_state ; sh:hasValue "DONE" ] ; sh:property [ sh:path p:wait_kind ; sh:hasValue "" ] ;'
        ' sh:property [ sh:path p:probe_state ; sh:hasValue "" ] ]',
        f'  [ sh:property [ sh:path p:step_state ; sh:in ("READY" "WAITING") ] ; sh:property [ sh:path p:wait_kind ; sh:in ({" ".join(lit(k) for k in WAIT_KINDS)}) ] ;'
        ' sh:property [ sh:path p:wait_condition ; sh:minLength 1 ] ; sh:property [ sh:path p:decider ; sh:minLength 1 ] ;'
        ' sh:property [ sh:path p:next_action ; sh:minLength 1 ] ; sh:property [ sh:path p:probe_state ; sh:in ("MET" "UNMET") ] ;'
        ' sh:property [ sh:path p:observed_at ; sh:pattern "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$" ] ]',
        ' ) ;',
        ' sh:not [ sh:and ( [ sh:property [ sh:path p:step_state ; sh:hasValue "WAITING" ] ] [ sh:property [ sh:path p:ready ; sh:hasValue "true" ] ] ) ] .',
        '',
        'h:Edge a sh:NodeShape ; sh:targetClass kb:Relation ;',
        ' sh:property [ sh:path kb:authorityClass ; sh:hasValue "SECONDARY_AI" ; sh:maxCount 1 ] ;',
        ' sh:property [ sh:path kb:status ; sh:hasValue "PROPOSED" ; sh:maxCount 1 ] ;',
        ' sh:or (',
    ]
    for kind, scope, start, end in EDGES:
        L.append(f'  [ sh:property [ sh:path kb:relationType ; sh:hasValue "{kind}" ] ; sh:property [ sh:path kb:scope ; sh:hasValue "{scope}" ] ;'
                 f' sh:property [ sh:path kb:from ; sh:class role:{start} ] ; sh:property [ sh:path kb:to ; sh:class {"role:" + end if end else "kb:Anchor"} ] ]')
    L += [' ) .', '', '# Exact bindings from the authored data.']
    for w in d['weaknesses']:
        targets = [uid('stage-' + w['stage'])] + [uid('evidence-' + e) for e in w['evidence']] + \
                  [uid('cause-' + c) for c in w['causes']] + [uid('remedy-' + r) for r in w['remedies']]
        L.append(f'h:{w["id"]} a sh:NodeShape ; sh:targetNode {iri(uid("weakness-" + w["id"]))} ;'
                 f' sh:property [ sh:path r:REFERENCES ; sh:minCount {len(targets)} ; sh:maxCount {len(targets)} ] ;')
        L.append(' ;\n'.join(f' sh:property [ sh:path r:REFERENCES ; sh:hasValue {iri(t)} ]' for t in targets) + ' .')
    for r in d['remedies']:
        for dep in r['depends_on']:
            L.append(f'h:{r["id"]}_{dep} a sh:NodeShape ; sh:targetNode {iri(uid("remedy-" + r["id"]))} ; sh:property [ sh:path r:REFERENCES ; sh:hasValue {iri(uid("remedy-" + dep))} ] .')
    for e in d['evidence']:
        L.append(f'h:{e["id"]} a sh:NodeShape ; sh:targetNode {iri(uid("evidence-" + e["id"]))} ;'
                 f' sh:property [ sh:path p:result_sha256 ; sh:hasValue {lit(digest((ROOT / e["result_path"]).read_bytes()))} ] .')
    # Epistemic status is pinned to the authored data: a hypothesis cannot be promoted, a remedy's status and
    # an acceptance's run state cannot drift without changing weak-link.v1.json (and so the bound digest).
    for c in d['causes']:
        L.append(f'h:{c["id"]} a sh:NodeShape ; sh:targetNode {iri(uid("cause-" + c["id"]))} ; sh:property [ sh:path p:cause_status ; sh:hasValue {lit(c["status"])} ] .')
    for r in d['remedies']:
        L.append(f'h:{r["id"]}Status a sh:NodeShape ; sh:targetNode {iri(uid("remedy-" + r["id"]))} ; sh:property [ sh:path p:remedy_status ; sh:hasValue {lit(r["status"])} ] .')
    for r in d['remedies']:
        L.append(f'h:{r["id"]}Impl a sh:NodeShape ; sh:targetNode {iri(uid("remedy-" + r["id"]))} ; sh:property [ sh:path p:implementation_state ; sh:hasValue {lit(r["implementation_state"])} ] .')
    for a in d['acceptance']:
        L.append(f'h:{a["id"]}Run a sh:NodeShape ; sh:targetNode {iri(uid("acceptance-" + a["id"]))} ; sh:property [ sh:path p:execution_status ; sh:hasValue {lit(a["status"])} ] .')
    for l in d['causal_links']:
        L.append(f'h:{l["id"]}Status a sh:NodeShape ; sh:targetNode {iri(uid("link-" + l["id"]))} ; sh:property [ sh:path p:link_status ; sh:hasValue {lit(l["status"])} ] .')
    for b in d['blockers']:
        L.append(f'h:{b["id"]}State a sh:NodeShape ; sh:targetNode {iri(uid("blocker-" + b["id"]))} ; sh:property [ sh:path p:blocker_state ; sh:hasValue {lit(b["state"])} ] .')
    for k in d['steps']:
        L.append(f'h:{k["id"]}State a sh:NodeShape ; sh:targetNode {iri(uid("step-" + k["id"]))} ; sh:property [ sh:path p:step_state ; sh:hasValue {lit(k["state"])} ] .')
    for w in d['weaknesses']:
        L.append(f'h:{w["id"]}Severity a sh:NodeShape ; sh:targetNode {iri(uid("weakness-" + w["id"]))} ; sh:property [ sh:path p:severity ; sh:hasValue {lit(w["severity"])} ] .')
    return ('\n'.join(L) + '\n').encode()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('action', choices=['shapes', 'build', 'probe'])
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    if a.action == 'probe':
        now = observe()
        if a.check:
            old = {s['step']: (s['state'], s['ready']) for s in json.loads((ROOT / PROBE).read_bytes())['steps']}
            changed = [s['step'] for s in now['steps'] if old.get(s['step']) != (s['state'], s['ready'])]
            print(json.dumps({'status': 'PROBE_CHANGED' if changed else 'PROBE_UNCHANGED', 'changed': changed}))
            raise SystemExit(1 if changed else 0)
        write_bytes(ROOT / PROBE, (json.dumps(now, ensure_ascii=False, indent=2) + '\n').encode())
        print(json.dumps({'status': 'PROBED', 'ready': [s['step'] for s in now['steps'] if s['ready']],
                          'waiting': [s['step'] for s in now['steps'] if not s['ready']]}))
        return
    if a.action == 'shapes':
        out = make_shapes()
        if a.check and (ROOT / SHAPES).read_bytes() != out:
            raise SystemExit('shapes differ from their generator inputs')
        if not a.check:
            write_bytes(ROOT / SHAPES, out)
        print(json.dumps({'status': 'SHAPES_CHECKED' if a.check else 'SHAPES_BUILT', 'bytes': len(out)}))
    else:
        b = make_bundle()
        if a.check and json.loads((ROOT / BUNDLE).read_bytes()) != b:
            raise SystemExit('graph differs from its bound inputs')
        if not a.check:
            write_bytes(ROOT / BUNDLE, (json.dumps(b, ensure_ascii=False, indent=2) + '\n').encode())
        print(json.dumps({'status': 'GRAPH_CHECKED' if a.check else 'GRAPH_BUILT', **b['expected_counts']}))


if __name__ == '__main__':
    main()
