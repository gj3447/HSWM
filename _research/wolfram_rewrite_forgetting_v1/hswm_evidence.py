"""Add pinned HSWM rule-forgetting evidence to a SetReplace comparison graph.

This projection reuses native HSWM URIs. It does not write a HSWM policy or
claim that policy learning is hypergraph rewriting.
"""
import gzip
import hashlib
import json
from pathlib import Path

from rdflib import Graph, Literal, Namespace, RDF, URIRef
from rdflib.namespace import DCTERMS, PROV, RDFS, XSD

S = Namespace("urn:hswm:setreplace-study:")
H = Namespace("urn:hswm:activation-history:")
HSWM_REPO = "https://github.com/gj3447/HSWM"
RULE_REVISION = "5b1ea59475ecdc1280afda3c3389c5191eb65f4d"
ORDER_REVISION = "153edadf64f1ec6dc03dcd8870c1c189be0bc56e"
EVIDENCE_HASH = "69f6b534269b3e22efcbbd9ddbb33c5aa7ce2d2145ce725b9c8f2c2f0201b770"
ORDER_HASH = "edbd82cc313947f75d0e23a278db6a347e36cc0c1f6ea6bc0c7ce6b247db0a7c"
HERE = Path(__file__).resolve().parent
CONTEXT_EVIDENCE = HERE.parent / "contextual_rule_forgetting_v1" / "evidence.ttl"
ORDER_EVIDENCE = HERE.parent / "contextual_rule_forgetting_v1" / "order-placebo.nt.gz"


def _need(ok, detail):
    if not ok:
        raise ValueError(detail)


def _hash(path, expected):
    raw = path.read_bytes()
    _need(hashlib.sha256(raw).hexdigest() == expected, f"source digest differs: {path}")
    return raw


def _url(revision, relative):
    return URIRef(f"{HSWM_REPO}/blob/{revision}/{relative}")


def _copy_subject(source, target, subject):
    triples = list(source.triples((subject, None, None)))
    _need(triples, f"missing native subject: {subject}")
    for triple in triples:
        target.add(triple)


def _policy_for(branch, revision, source):
    tip = source.value(branch, H.tip)
    _need(tip is not None, f"branch has no tip: {branch}")
    current = tip
    seen = set()
    while True:
        _need(current not in seen, "cyclic HSWM policy history")
        seen.add(current)
        value = source.value(current, H.revision)
        _need(value is not None, f"policy revision missing: {current}")
        if int(value) == revision:
            return current
        parent = source.value(current, PROV.wasRevisionOf)
        _need(parent is not None and int(value) > revision, "requested history revision absent")
        current = parent


def _weight(source, policy, context, rule_uid):
    matches = []
    for node in source.subjects(H.policy, policy):
        probe = source.value(node, H.probe)
        member = set(source.objects(node, H.member))
        rule = next((m for m in member if source.value(m, H.uid) == Literal(rule_uid)), None)
        if probe is not None and source.value(probe, H.event) is not None:
            event = str(source.value(probe, H.event))
            if json.loads(event).get("contextId") == context and rule is not None:
                matches.append((node, probe, rule))
    _need(len(matches) == 1, f"ambiguous or missing {context}/{rule_uid} weight for {policy}")
    return matches[0]


def _copy_weight(source, target, item):
    weight, probe, rule = item
    _copy_subject(source, target, weight)
    _copy_subject(source, target, probe)
    for feature in source.objects(probe, H.feature):
        _copy_subject(source, target, feature)
    _copy_subject(source, target, rule)
    for role in source.objects(rule, H.role):
        _copy_subject(source, target, role)
    return weight


def add_hswm(graph):
    """Add the bounded HSWM comparison projection and return stable evidence IDs."""
    raw = _hash(CONTEXT_EVIDENCE, EVIDENCE_HASH)
    history = Graph().parse(data=raw, format="turtle")
    order = Graph().parse(data=gzip.decompress(_hash(ORDER_EVIDENCE, ORDER_HASH)), format="nt")

    source = URIRef("urn:hswm:setreplace-study:hswm-contextual-rule-evidence")
    order_source = URIRef("urn:hswm:setreplace-study:hswm-order-placebo-evidence")
    graph.add((source, RDF.type, S.SourceArtifact))
    graph.add((source, DCTERMS.source, _url(RULE_REVISION, "_research/contextual_rule_forgetting_v1/evidence.ttl")))
    graph.add((source, S.sha256, Literal(EVIDENCE_HASH)))
    graph.add((order_source, RDF.type, S.SourceArtifact))
    graph.add((order_source, DCTERMS.source, _url(ORDER_REVISION, "_research/contextual_rule_forgetting_v1/order-placebo.nt.gz")))
    graph.add((order_source, S.sha256, Literal(ORDER_HASH)))

    learned = URIRef("urn:hswm:rule-forgetting-study:learned")
    frozen = URIRef("urn:hswm:rule-forgetting-study:frozen")
    learned_r6 = _policy_for(learned, 6, history)
    learned_r7 = _policy_for(learned, 7, history)
    learned_r8 = _policy_for(learned, 8, history)
    frozen_r6 = _policy_for(frozen, 6, history)
    for branch in (learned, frozen):
        graph.add((branch,RDF.type,H.StudyBranch))
        graph.add((branch,H.tip,history.value(branch,H.tip)))
        graph.add((branch,DCTERMS.source,source))
    for policy in history.subjects(RDF.type,H.PolicyRevision):
        for field in (RDF.type,H.revision,H.uid,H.content,H.lineage,H.schemaVersion,PROV.wasRevisionOf):
            for value in history.objects(policy,field):
                graph.add((policy,field,value))
        graph.add((policy,DCTERMS.source,source))
    for policy in (learned_r6, learned_r7, learned_r8, frozen_r6):
        for context in ("modern", "archive"):
            for rule_uid in ("rule:legacy", "rule:current"):
                _copy_weight(history, graph, _weight(history, policy, context, rule_uid))
    intervention = URIRef("urn:hswm:rule-forgetting-study:arm-intervention")
    _copy_subject(history, graph, intervention)

    for budget in range(3):
        observer = URIRef(f"urn:hswm:setreplace-study:hswm-observer/{budget}")
        graph.add((observer, RDF.type, S.PolicyObserver))
        graph.add((observer, S.budget, Literal(budget, datatype=XSD.integer)))
        graph.add((observer, S.observesPolicy, learned_r8))
        graph.add((observer, S.targetPolicy, learned_r6))
        graph.add((observer, PROV.wasDerivedFrom, source))
        current = learned_r8
        found = False
        for step in range(budget + 1):
            graph.add((observer,S.readPolicy,current))
            if current == learned_r6:
                weight, _, _ = _weight(history, current, "modern", "rule:legacy")
                graph.add((observer, S.recalledMean, history.value(weight, H.mean)))
                graph.add((observer, S.recalledPolicy, current))
                found = True
                break
            if step < budget:
                current = history.value(current, PROV.wasRevisionOf)
                if current is None:
                    break
        graph.add((observer, S.found, Literal(found)))

    local = URIRef("urn:hswm:setreplace-study:hswm-archive-preserved")
    archive_weight, _, _ = _weight(history, learned_r8, "archive", "rule:legacy")
    before_weight, _, _ = _weight(history, learned_r6, "archive", "rule:legacy")
    graph.add((local, RDF.type, S.ContextPolicyEffect))
    graph.add((local, S.policy, learned_r8))
    graph.add((local, S.contextId, Literal("archive")))
    graph.add((local, S.weightEvidence, archive_weight))
    graph.add((local, S.beforeWeightEvidence, before_weight))
    graph.add((local, S.mean, history.value(archive_weight, H.mean)))
    graph.add((local, PROV.wasDerivedFrom, source))

    review, = order.subjects(RDF.type, H.RuleReview)
    # Keep the native decision identity and fields, with the complete controls in the pinned N-Triples.
    for predicate in (RDF.type,H.protocol,H.decision,H.reason,H.delta,H.groups,H.orderDisagreements,H.repeatDisagreements,H.authority):
        value, = order.objects(review,predicate)
        graph.add((review,predicate,value))
    protocol=order.value(review,H.protocol)
    for predicate in (RDF.type,H.method,H.contextId,H.minimumEffect):
        value, = order.objects(protocol,predicate)
        graph.add((protocol,predicate,value))
    graph.add((review,DCTERMS.source,order_source))
    _need(str(order.value(review,H.decision))=="HOLD" and str(order.value(review,H.reason))=="ORDER_DEPENDENT" and
          int(order.value(review,H.delta))==1 and int(order.value(review,H.orderDisagreements))==16 and
          int(order.value(review,H.repeatDisagreements))==16,"unexpected v2 placebo evidence")
    _need(history.value(intervention, H.before) == frozen_r6 and history.value(intervention, H.after) == learned_r8,
          "intervention endpoints differ")

    scope = _url(ORDER_REVISION, "docs/agent-rules/CONTEXTUAL_FORGETTING.md")
    graph.add((scope, RDF.type, S.ScopeContract))
    graph.add((scope, RDFS.label, Literal("HSWM 규칙 원문 보존·문맥별 W 약화 범위", lang="ko")))
    graph.add((scope, RDFS.seeAlso, source))

    return {
        "history": learned_r6,
        "observer": URIRef("urn:hswm:setreplace-study:hswm-observer/2"),
        "local": local,
        "weight": intervention,
        "order": review,
        "scope": scope,
    }
