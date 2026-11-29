"""Deterministic RDF projection for bounded source-return bundle decisions."""

from __future__ import annotations

import json
import re
from typing import Any


_BASE = "urn:hswm:source-return-bundle:v1:"
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_UID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
GRAPH_FIELDS = frozenset({
    "sourceSha256", "analysisTrace", "judgeTrace", "referenceGroups", "relation",
    "lexical", "pool", "certificate", "selected", "reason", "accepted", "support_status",
})
_FALLBACK_REASONS = frozenset({
    "CERTIFICATE_ABSENT",
    "CERTIFICATE_NOT_OBJECT",
    "CERTIFICATE_KEYS_INVALID",
    "CERTIFICATE_SOURCE_SHA_MISMATCH",
    "CERTIFICATE_INDICES_NOT_LIST",
    "CERTIFICATE_INDICES_EMPTY",
    "CERTIFICATE_INDICES_OVER_LIMIT",
    "CERTIFICATE_INDEX_OUT_OF_RANGE",
    "CERTIFICATE_INDICES_DUPLICATE",
    "CERTIFICATE_OUTSIDE_CANDIDATE_POOL",
})
_PREFIX = """@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sr: <urn:hswm:source-return-bundle:v1:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

"""


def _literal(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _integer(value: int) -> str:
    return f'"{value}"^^xsd:integer'


def _boolean(value: bool) -> str:
    return '"true"^^xsd:boolean' if value else '"false"^^xsd:boolean'


def _uri(*parts: str) -> str:
    return "<" + _BASE + "/".join(parts) + ">"


def _node(subject: str, properties: list[tuple[str, str]]) -> str:
    separator = " ;" + chr(10) + "    "
    return subject + " " + separator.join(f"{key} {value}" for key, value in properties) + " ." + chr(10)


def _status(selected: list[int], groups: list[list[int]]) -> str:
    if not groups:
        return "NOT_APPLICABLE"
    return "PASS" if any(set(group).issubset(selected) for group in groups) else "FAIL"


def _transition(baseline: str, selected: str) -> str:
    if baseline == "NOT_APPLICABLE":
        return "NOT_APPLICABLE"
    if baseline == "FAIL" and selected == "PASS":
        return "GAIN"
    if baseline == "PASS" and selected == "FAIL":
        return "LOSS"
    return "TIE"


def _validate_indexes(name: str, values: object, maximum: int = 3) -> list[int]:
    if not isinstance(values, list) or len(values) > maximum:
        raise ValueError(f"{name} must be an index list with at most {maximum} values")
    if len(set(values)) != len(values) or not all(type(value) is int and value >= 0 for value in values):
        raise ValueError(f"{name} must contain unique non-negative integer indexes")
    return list(values)


def _validate_case(scope: str, case_id: str, case: object) -> dict[str, Any]:
    if not _UID.fullmatch(scope) or not _UID.fullmatch(case_id):
        raise ValueError("cohort and case IDs must be lowercase stable identifiers")
    if not isinstance(case, dict) or set(case) != GRAPH_FIELDS:
        raise ValueError("case must contain only the frozen bundle API fields")
    for field in ("sourceSha256", "analysisTrace", "judgeTrace"):
        if not isinstance(case[field], str) or not _SHA256.fullmatch(case[field]):
            raise ValueError(f"{field} must be a lowercase SHA-256 digest")
    if case["relation"] not in {"SUPPORTED", "REFUTED", "INSUFFICIENT"}:
        raise ValueError("relation must be SUPPORTED, REFUTED, or INSUFFICIENT")
    if not isinstance(case["referenceGroups"], list) or not all(
        isinstance(group, list) and group and len(set(group)) == len(group)
        and all(type(index) is int and index >= 0 for index in group)
        for group in case["referenceGroups"]
    ):
        raise ValueError("referenceGroups must contain unique non-empty index alternatives")
    if (case["relation"] == "INSUFFICIENT") != (not case["referenceGroups"]):
        raise ValueError("INSUFFICIENT requires no rationale sets; other relations require one")
    lexical = _validate_indexes("lexical", case["lexical"])
    certificate = _validate_indexes("certificate", case["certificate"], maximum=5)
    selected = _validate_indexes("selected", case["selected"])
    if not isinstance(case["pool"], list) or len(set(case["pool"])) != len(case["pool"]) or not all(
        type(index) is int and index >= 0 for index in case["pool"]
    ):
        raise ValueError("pool must contain unique non-negative integer indexes")
    pool = list(case["pool"])
    if not set(lexical).issubset(pool):
        raise ValueError("pool must include all lexical indexes")
    if not isinstance(case["accepted"], bool) or not isinstance(case["reason"], str) or not isinstance(case["support_status"], str):
        raise ValueError("decision fields have invalid types")
    if case["accepted"]:
        expected = list(certificate)
        for index in lexical:
            if len(expected) == 3:
                break
            if index not in expected:
                expected.append(index)
        if not certificate or len(certificate) > 3 or not set(certificate).issubset(pool) or selected != expected:
            raise ValueError("accepted certificate must be whole, in-pool, and prefix the selected bundle")
        if case["reason"] != "CERTIFICATE_ACCEPTED" or case["support_status"] != "HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED":
            raise ValueError("accepted certificate has an invalid evidence status")
    else:
        if (selected != lexical or case["support_status"] != "UNCONFIRMED_SEARCH_CANDIDATE"
                or case["reason"] not in _FALLBACK_REASONS):
            raise ValueError("fallback must retain lexical order and unconfirmed status")
    return {
        **case,
        "lexical": lexical,
        "pool": pool,
        "certificate": certificate,
        "selected": selected,
    }


def _case_uri(scope: str, case_id: str) -> str:
    return _uri("cohort", scope, "case", case_id)


def _sentence_uri(scope: str, case_id: str, index: int) -> str:
    return _uri("cohort", scope, "case", case_id, "sentence", str(index))


def _bundle_uri(scope: str, case_id: str, kind: str) -> str:
    return _uri("cohort", scope, "case", case_id, "bundle", kind)


def _members(nodes: list[str], scope: str, case_id: str, kind: str, values: list[int], case_uri: str) -> str:
    bundle = _bundle_uri(scope, case_id, kind)
    nodes.append(_node(bundle, [
        ("a", "sr:Bundle"),
        ("sr:case", case_uri),
        ("sr:bundleKind", _literal(kind)),
    ]))
    for order, index in enumerate(values, start=1):
        nodes.append(_node(_uri("cohort", scope, "case", case_id, "bundle", kind, "member", str(order)), [
            ("a", "sr:BundleMembership"),
            ("sr:case", case_uri),
            ("sr:bundle", bundle),
            ("sr:sentence", _sentence_uri(scope, case_id, index)),
            ("sr:selectionOrder", _integer(order)),
        ]))
    return bundle


def write_turtle(cohorts: dict[str, dict[str, dict[str, Any]]]) -> str:
    """Write a deterministic RDF 1.1 Turtle projection for frozen bundle cases."""
    if not isinstance(cohorts, dict) or not cohorts:
        raise ValueError("cohorts must be a non-empty mapping")
    nodes: list[str] = []
    for scope in sorted(cohorts):
        cases = cohorts[scope]
        if not isinstance(cases, dict):
            raise ValueError("cohort cases must be a mapping")
        cohort_uri = _uri("cohort", scope)
        nodes.append(_node(cohort_uri, [
            ("a", "sr:Cohort, prov:Entity"),
            ("sr:cohortId", _literal(scope)),
            ("sr:scope", _literal("FROZEN_DEVELOPMENT" if scope == "development" else "FROZEN_TRANSFER")),
            ("prov:wasDerivedFrom", _uri("prior-diagnosis", "e47971ccc94c86014840a003e52956319dc02901f460bfdeadb3bddedc9d1e21")),
        ]))
        for case_id in sorted(cases):
            case = _validate_case(scope, case_id, cases[case_id])
            case_uri = _case_uri(scope, case_id)
            nodes.append(_node(case_uri, [
                ("a", "sr:Case, prov:Entity"),
                ("sr:inCohort", cohort_uri),
                ("sr:caseId", _literal(case_id)),
                ("sr:sourceSha256", _literal(case["sourceSha256"])),
                ("sr:analysisTraceSha256", _literal(case["analysisTrace"])),
                ("sr:judgeTraceSha256", _literal(case["judgeTrace"])),
                ("prov:wasDerivedFrom", _uri("native-trace", case["analysisTrace"])),
                ("prov:wasDerivedFrom", _uri("native-trace", case["judgeTrace"])),
                ("sr:relation", _literal(case["relation"])),
            ]))
            all_indexes = sorted(
                set(case["pool"]) | set(case["certificate"])
                | {index for group in case["referenceGroups"] for index in group}
            )
            for index in all_indexes:
                nodes.append(_node(_sentence_uri(scope, case_id, index), [
                    ("a", "sr:SentenceReference"),
                    ("sr:case", case_uri),
                    ("sr:index", _integer(index)),
                ]))
            for set_order, group in enumerate(case["referenceGroups"], start=1):
                rationale = _uri("cohort", scope, "case", case_id, "rationale", str(set_order))
                nodes.append(_node(rationale, [
                    ("a", "sr:RationaleSet"),
                    ("sr:case", case_uri),
                    ("sr:ordinal", _integer(set_order)),
                ]))
                for order, index in enumerate(group, start=1):
                    nodes.append(_node(_uri("cohort", scope, "case", case_id, "rationale", str(set_order), "member", str(order)), [
                        ("a", "sr:RationaleMembership"),
                        ("sr:case", case_uri),
                        ("sr:rationaleSet", rationale),
                        ("sr:sentence", _sentence_uri(scope, case_id, index)),
                        ("sr:selectionOrder", _integer(order)),
                    ]))
            lexical = _members(nodes, scope, case_id, "lexical", case["lexical"], case_uri)
            pool = _members(nodes, scope, case_id, "pool", case["pool"], case_uri)
            certificate = _members(nodes, scope, case_id, "certificate", case["certificate"], case_uri)
            selected = _members(nodes, scope, case_id, "selected", case["selected"], case_uri)
            baseline_status = _status(case["lexical"], case["referenceGroups"])
            selected_status = _status(case["selected"], case["referenceGroups"])
            nodes.append(_node(_uri("cohort", scope, "case", case_id, "decision"), [
                ("a", "sr:DecisionAudit"),
                ("sr:case", case_uri),
                ("sr:lexicalBundle", lexical),
                ("sr:poolBundle", pool),
                ("sr:certificateBundle", certificate),
                ("sr:selectedBundle", selected),
                ("sr:reason", _literal(case["reason"])),
                ("sr:accepted", _boolean(case["accepted"])),
                ("sr:supportStatus", _literal(case["support_status"])),
                ("sr:baselineStatus", _literal(baseline_status)),
                ("sr:selectedStatus", _literal(selected_status)),
                ("sr:transition", _literal(_transition(baseline_status, selected_status))),
            ]))
    return _PREFIX + chr(10).join(nodes)
