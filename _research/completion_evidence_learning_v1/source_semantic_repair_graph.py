"""Deterministic RDF projection for source-semantic repair diagnosis fixtures."""

from __future__ import annotations

import json
import math
import re
from typing import Any


_BASE = "urn:hswm:source-semantic-repair:v1:"
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_UID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
_REQUIRED_FIELDS = frozenset({
    "sourceSha256", "judgeTrace", "analysisTrace", "historicalVerdict",
    "refutationStatus", "refutationReason", "retrievalStatus", "baseline",
    "selected", "comparisonIndices", "certificate", "referenceGroups", "relation",
})
_OPTIONAL_FIELDS = frozenset({"comparisonRecord", "checkedQuotes"})
_VERDICTS = frozenset({"SUPPORTED", "REFUTED", "INSUFFICIENT"})
_STATUSES = frozenset({"REFUTED", "INSUFFICIENT", "REVIEW_REQUIRED", "NOT_APPLICABLE"})
_RETRIEVAL = frozenset({"NOT_TRIGGERED", "FOUND", "NO_ELIGIBLE_COMPARISON", "AMBIGUOUS_MULTIPLE_COMPARISONS"})
_DESIGN_SOURCES = (
    "https://aclanthology.org/P08-1118/",
    "https://aclanthology.org/K19-1033/",
    "https://aclanthology.org/2020.bionlp-1.13/",
    "https://aclanthology.org/2020.emnlp-main.609/",
    "https://aclanthology.org/2020.findings-emnlp.117/",
)
_PREFIX = """@prefix dct: <http://purl.org/dc/terms/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sr: <urn:hswm:source-semantic-repair:v1:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

"""


def _literal(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _integer(value: int) -> str:
    return f'"{value}"^^xsd:integer'


def _uri(*parts: str) -> str:
    return "<" + _BASE + "/".join(parts) + ">"


def _node(subject: str, properties: list[tuple[str, str]]) -> str:
    separator = " ;" + chr(10) + "    "
    return subject + " " + separator.join(f"{key} {value}" for key, value in properties) + " ." + chr(10)


def _indexes(name: str, value: object) -> list[int]:
    if not isinstance(value, list) or len(value) != len(set(value)):
        raise ValueError(f"{name} must contain unique integer indexes")
    if not all(type(index) is int and index >= 0 for index in value):
        raise ValueError(f"{name} must contain non-negative integer indexes")
    return list(value)


def _groups(value: object) -> list[list[int]]:
    if not isinstance(value, list):
        raise ValueError("referenceGroups must be a list")
    groups = [_indexes("reference group", group) for group in value]
    if any(not group for group in groups):
        raise ValueError("reference groups must be non-empty")
    return groups


def _comparison(value: object) -> dict[str, Any] | None:
    if value is None:
        return None
    fields = {"index", "endpoint", "unit", "denominator", "population", "kind", "groups"}
    if not isinstance(value, dict) or set(value) != fields:
        raise ValueError("comparisonRecord has invalid fields")
    if type(value["index"]) is not int or value["index"] < 0:
        raise ValueError("comparisonRecord index is invalid")
    if value["denominator"] is not None and (type(value["denominator"]) is not int or value["denominator"] <= 0):
        raise ValueError("comparisonRecord denominator must be positive or unknown")
    if not all(isinstance(value[field], str) and value[field] for field in ("endpoint", "unit", "population", "kind")):
        raise ValueError("comparisonRecord text fields are invalid")
    groups = value["groups"]
    if not isinstance(groups, list) or len(groups) != 2:
        raise ValueError("comparisonRecord requires exactly two group values")
    checked = []
    for group in groups:
        if not isinstance(group, dict) or set(group) != {"group", "value"}:
            raise ValueError("comparison group fields are invalid")
        if not isinstance(group["group"], str) or not group["group"]:
            raise ValueError("comparison group name is invalid")
        if isinstance(group["value"], bool) or not isinstance(group["value"], (int, float)) or not math.isfinite(group["value"]):
            raise ValueError("comparison group value is invalid")
        checked.append(dict(group))
    if checked[0]["group"] == checked[1]["group"]:
        raise ValueError("comparison groups must be distinct")
    return {**value, "groups": checked}


def _quotes(value: object) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        raise ValueError("checkedQuotes must be a list")
    quotes = []
    indexes = set()
    for quote in value:
        if not isinstance(quote, dict) or set(quote) != {"index", "sha256"}:
            raise ValueError("checked quote fields are invalid")
        if type(quote["index"]) is not int or quote["index"] < 0 or quote["index"] in indexes:
            raise ValueError("checked quote index is invalid")
        if not isinstance(quote["sha256"], str) or not _SHA256.fullmatch(quote["sha256"]):
            raise ValueError("checked quote digest is invalid")
        indexes.add(quote["index"])
        quotes.append(dict(quote))
    return quotes


def _complete(selected: list[int], groups: list[list[int]]) -> bool:
    return any(set(group).issubset(selected) for group in groups)


def _coverage(selected: list[int], groups: list[list[int]]) -> str:
    if not groups:
        return "NOT_APPLICABLE"
    return "PASS" if _complete(selected, groups) else "FAIL"


def _validate_case(scope: str, case_id: str, raw: object) -> dict[str, Any]:
    if scope not in {"development", "transfer"} or not _UID.fullmatch(case_id):
        raise ValueError("scope and case IDs must be stable")
    if not isinstance(raw, dict) or not _REQUIRED_FIELDS <= set(raw) or set(raw) - _REQUIRED_FIELDS - _OPTIONAL_FIELDS:
        raise ValueError("case must contain only the source semantic repair API fields")
    case = dict(raw)
    for field in ("sourceSha256", "judgeTrace", "analysisTrace"):
        if not isinstance(case[field], str) or not _SHA256.fullmatch(case[field]):
            raise ValueError(f"{field} must be a SHA-256 digest")
    if case["historicalVerdict"] not in _VERDICTS:
        raise ValueError("historicalVerdict is invalid")
    if case["refutationStatus"] not in _STATUSES:
        raise ValueError("refutationStatus is invalid")
    if case["retrievalStatus"] not in _RETRIEVAL:
        raise ValueError("retrievalStatus is invalid")
    if not all(isinstance(case[field], str) and case[field] for field in ("refutationReason", "relation")):
        raise ValueError("textual decision fields are invalid")
    for field in ("baseline", "selected", "comparisonIndices", "certificate"):
        case[field] = _indexes(field, case[field])
    case["referenceGroups"] = _groups(case["referenceGroups"])
    case["comparisonRecord"] = _comparison(case.get("comparisonRecord"))
    case["checkedQuotes"] = _quotes(case.get("checkedQuotes", []))
    if case["historicalVerdict"] != "REFUTED" and case["refutationStatus"] != "NOT_APPLICABLE":
        raise ValueError("non-refuted historical verdict cannot issue a refutation status")
    if case["historicalVerdict"] == "REFUTED" and case["refutationStatus"] == "NOT_APPLICABLE":
        raise ValueError("refuted historical verdict requires its recorded verifier status")
    if case["refutationStatus"] == "REFUTED" and not case["checkedQuotes"]:
        raise ValueError("refuted status requires a source-bound checked quote")
    return case


def _case_uri(scope: str, case_id: str) -> str:
    return _uri("cohort", scope, "case", case_id)


def _sentence_uri(scope: str, case_id: str, index: int) -> str:
    return _uri("cohort", scope, "case", case_id, "sentence", str(index))


def _bundle_uri(scope: str, case_id: str, kind: str) -> str:
    return _uri("cohort", scope, "case", case_id, "bundle", kind)


def _bundle(nodes: list[str], scope: str, case_id: str, kind: str, values: list[int], case_uri: str) -> str:
    bundle = _bundle_uri(scope, case_id, kind)
    nodes.append(_node(bundle, [
        ("a", "sr:SelectionBundle"),
        ("sr:case", case_uri),
        ("sr:bundleKind", _literal(kind)),
    ]))
    for position, index in enumerate(values, start=1):
        nodes.append(_node(_uri("cohort", scope, "case", case_id, "bundle", kind, "member", str(position)), [
            ("a", "sr:SelectionMembership"),
            ("sr:case", case_uri),
            ("sr:bundle", bundle),
            ("sr:sentence", _sentence_uri(scope, case_id, index)),
            ("sr:selectionOrder", _integer(position)),
        ]))
    return bundle


def _decimal(value: int | float) -> str:
    return f'"{value}"^^xsd:decimal'


def write_turtle(cases: dict[str, dict[str, dict[str, Any]]]) -> str:
    """Project synthetic or source-pinned diagnostic cases without original text."""
    if not isinstance(cases, dict) or set(cases) - {"development", "transfer"} or not cases:
        raise ValueError("cases must contain one or both named scopes")
    nodes: list[str] = []
    run = _uri("run", "source-semantic-repair")
    nodes.append(_node(run, [
        ("a", "sr:DiagnosticRun, prov:Activity"),
        ("sr:scope", _literal("SOURCE_SEMANTIC_REPAIR_DIAGNOSTIC")),
    ]))
    for number, url in enumerate(_DESIGN_SOURCES, start=1):
        source = _uri("run", "source", str(number))
        nodes.append(_node(source, [
            ("a", "sr:DesignSource, prov:Entity"),
            ("sr:sourceIndex", _integer(number)),
            ("dct:source", "<" + url + ">"),
        ]))
        nodes.append(_node(_uri("run", "source-use", str(number)), [
            ("a", "prov:Usage"),
            ("prov:activity", run),
            ("prov:entity", source),
            ("sr:role", _literal("RUN_LEVEL_DESIGN_REFERENCE")),
        ]))
    for scope in sorted(cases):
        cohort = cases[scope]
        if not isinstance(cohort, dict):
            raise ValueError("scope must map case IDs to cases")
        cohort_uri = _uri("cohort", scope)
        nodes.append(_node(cohort_uri, [
            ("a", "sr:Cohort, prov:Entity"),
            ("sr:cohortId", _literal(scope)),
        ]))
        for case_id in sorted(cohort):
            case = _validate_case(scope, case_id, cohort[case_id])
            case_uri = _case_uri(scope, case_id)
            nodes.append(_node(case_uri, [
                ("a", "sr:Case, prov:Entity"),
                ("sr:inCohort", cohort_uri),
                ("sr:caseId", _literal(case_id)),
                ("sr:sourceSha256", _literal(case["sourceSha256"])),
                ("sr:historicalVerdict", _literal(case["historicalVerdict"])),
                ("sr:relation", _literal(case["relation"])),
                ("prov:wasDerivedFrom", _uri("trace", case["analysisTrace"])),
                ("prov:wasDerivedFrom", _uri("trace", case["judgeTrace"])),
            ]))
            comparison_index = set() if case["comparisonRecord"] is None else {case["comparisonRecord"]["index"]}
            indexes = sorted(set(case["baseline"]) | set(case["selected"]) | set(case["comparisonIndices"]) | set(case["certificate"]) | {index for group in case["referenceGroups"] for index in group} | {quote["index"] for quote in case["checkedQuotes"]} | comparison_index)
            for index in indexes:
                nodes.append(_node(_sentence_uri(scope, case_id, index), [
                    ("a", "sr:SentenceReference"),
                    ("sr:case", case_uri),
                    ("sr:index", _integer(index)),
                ]))
            for ordinal, group in enumerate(case["referenceGroups"], start=1):
                group_uri = _uri("cohort", scope, "case", case_id, "reference-group", str(ordinal))
                nodes.append(_node(group_uri, [
                    ("a", "sr:ReferenceGroup"),
                    ("sr:case", case_uri),
                    ("sr:ordinal", _integer(ordinal)),
                ]))
                for position, index in enumerate(group, start=1):
                    nodes.append(_node(_uri("cohort", scope, "case", case_id, "reference-group", str(ordinal), "member", str(position)), [
                        ("a", "sr:ReferenceMembership"),
                        ("sr:case", case_uri),
                        ("sr:referenceGroup", group_uri),
                        ("sr:sentence", _sentence_uri(scope, case_id, index)),
                        ("sr:selectionOrder", _integer(position)),
                    ]))
            baseline = _bundle(nodes, scope, case_id, "baseline", case["baseline"], case_uri)
            selected = _bundle(nodes, scope, case_id, "selected", case["selected"], case_uri)
            comparison = _bundle(nodes, scope, case_id, "comparison", case["comparisonIndices"], case_uri)
            certificate = _bundle(nodes, scope, case_id, "certificate", case["certificate"], case_uri)
            decision = _uri("cohort", scope, "case", case_id, "decision")
            decision_properties = [
                ("a", "sr:RefutationDecision, prov:Entity"),
                ("sr:case", case_uri),
                ("sr:baselineBundle", baseline),
                ("sr:selectedBundle", selected),
                ("sr:comparisonBundle", comparison),
                ("sr:certificateBundle", certificate),
                ("sr:refutationStatus", _literal(case["refutationStatus"])),
                ("sr:refutationReason", _literal(case["refutationReason"])),
                ("sr:retrievalStatus", _literal(case["retrievalStatus"])),
                ("sr:baselineCoverage", _literal(_coverage(case["baseline"], case["referenceGroups"]))),
                ("sr:selectedCoverage", _literal(_coverage(case["selected"], case["referenceGroups"]))),
            ]
            for position, quote in enumerate(case["checkedQuotes"], start=1):
                quote_uri = _uri("cohort", scope, "case", case_id, "checked-quote", str(position))
                nodes.append(_node(quote_uri, [
                    ("a", "sr:CheckedQuote"),
                    ("sr:case", case_uri),
                    ("sr:sentence", _sentence_uri(scope, case_id, quote["index"])),
                    ("sr:sha256", _literal(quote["sha256"])),
                ]))
                decision_properties.append(("sr:checkedQuote", quote_uri))
            if case["comparisonRecord"] is not None:
                record = case["comparisonRecord"]
                record_uri = _uri("cohort", scope, "case", case_id, "comparison")
                nodes.append(_node(record_uri, [
                    ("a", "sr:ComparisonRecord"),
                    ("sr:case", case_uri),
                    ("sr:sourceIndex", _integer(record["index"])),
                    ("sr:sourceSentence", _sentence_uri(scope, case_id, record["index"])),
                    ("sr:comparisonBundle", comparison),
                    ("sr:selectedBundle", selected),
                    ("sr:endpoint", _literal(record["endpoint"])),
                    ("sr:unit", _literal(record["unit"])),
                    ("sr:population", _literal(record["population"])),
                    ("sr:kind", _literal(record["kind"])),
                ] + ([] if record["denominator"] is None else [("sr:denominator", _integer(record["denominator"]))])))
                for position, group in enumerate(record["groups"], start=1):
                    nodes.append(_node(_uri("cohort", scope, "case", case_id, "comparison", "group", str(position)), [
                        ("a", "sr:ComparisonGroupObservation"),
                        ("sr:comparison", record_uri),
                        ("sr:group", _literal(group["group"])),
                        ("sr:value", _decimal(group["value"])),
                        ("sr:ordinal", _integer(position)),
                    ]))
                decision_properties.append(("sr:comparisonRecord", record_uri))
            nodes.append(_node(decision, decision_properties))
    return _PREFIX + chr(10).join(nodes)
