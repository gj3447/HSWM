"""Deterministic RDF for bounded review-resolution loop records."""

from __future__ import annotations

import json
import re
from typing import Any

_BASE = "urn:hswm:review-resolution:v1:"
_SHA = re.compile(r"^[0-9a-f]{64}$")
_CASE = re.compile(r"^scifact-[0-9]+-[0-9]+$")
_DISPOSITION = re.compile(r"^[A-Z][A-Z0-9_]*$")
_TERMINALS = {"VERIFIED", "FAILED", "BLOCKED"}
_FIELDS = {
    "sourceSha256",
    "historicalVerdict",
    "originalIndices",
    "newIndices",
    "reviewDisposition",
    "scope",
    "externalSources",
    "negativeControl",
    "negativeControlPassed",
    "terminalState",
}
_PREFIX = """@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rr: <urn:hswm:review-resolution:v1:> .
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
    return (
        subject
        + " "
        + (" ;" + chr(10) + "    ").join(f"{key} {value}" for key, value in properties)
        + " ."
        + chr(10)
    )


def _indexes(name: str, value: object) -> list[int]:
    if (
        not isinstance(value, list)
        or len(value) != len(set(value))
        or not all(type(index) is int and index >= 0 for index in value)
    ):
        raise ValueError(f"{name} must contain unique non-negative indexes")
    return list(value)


def _validate(case_id: str, raw: object) -> dict[str, Any]:
    if not _CASE.fullmatch(case_id) or not isinstance(raw, dict) or set(raw) != _FIELDS:
        raise ValueError("case identity or fields invalid")
    source = raw["sourceSha256"]
    if not isinstance(source, str) or not _SHA.fullmatch(source):
        raise ValueError("sourceSha256 invalid")
    if raw["historicalVerdict"] not in {"SUPPORTED", "REFUTED", "INSUFFICIENT"}:
        raise ValueError("historicalVerdict invalid")
    original = _indexes("originalIndices", raw["originalIndices"])
    additional = _indexes("newIndices", raw["newIndices"])
    if set(original) & set(additional):
        raise ValueError("newIndices must be additional to originalIndices")
    if (
        not isinstance(raw["reviewDisposition"], str)
        or not _DISPOSITION.fullmatch(raw["reviewDisposition"])
        or raw["terminalState"] not in _TERMINALS
    ):
        raise ValueError("disposition or terminal state invalid")
    if not isinstance(raw["scope"], str) or not raw["scope"].strip() or "\n" in raw["scope"]:
        raise ValueError("scope must be a one-line explanation")
    if (
        not isinstance(raw["negativeControl"], str)
        or not raw["negativeControl"].strip()
        or type(raw["negativeControlPassed"]) is not bool
    ):
        raise ValueError("negative control invalid")
    sources = raw["externalSources"]
    if not isinstance(sources, list):
        raise TypeError("externalSources must be a list")
    checked_sources = []
    seen = set()
    for source_record in sources:
        if not isinstance(source_record, dict) or set(source_record) != {"url", "sha256", "locator"}:
            raise ValueError("external source fields invalid")
        url, digest, locator = source_record["url"], source_record["sha256"], source_record["locator"]
        if (
            not isinstance(url, str)
            or not url.startswith("https://")
            or not isinstance(digest, str)
            or not _SHA.fullmatch(digest)
            or not isinstance(locator, str)
            or not locator.strip()
        ):
            raise ValueError("external source values invalid")
        if (url, digest) in seen:
            raise ValueError("duplicate external source")
        seen.add((url, digest))
        checked_sources.append(dict(source_record))
    if raw["terminalState"] == "VERIFIED" and not raw["negativeControlPassed"]:
        raise ValueError("VERIFIED requires a passed negative control")
    if raw["reviewDisposition"] == "FULLTEXT_FOUND_CONDITIONAL" and not checked_sources:
        raise ValueError("FULLTEXT_FOUND_CONDITIONAL requires external fulltext provenance")
    return {**raw, "originalIndices": original, "newIndices": additional, "externalSources": checked_sources}


def _case_uri(case_id: str) -> str:
    return _uri("case", case_id)


def _sentence_uri(case_id: str, index: int) -> str:
    return _uri("case", case_id, "sentence", str(index))


def _index_set(nodes: list[str], case_id: str, kind: str, indexes: list[int], case_uri: str) -> str:
    identifier = _uri("case", case_id, "indexes", kind)
    nodes.append(
        _node(identifier, [("a", "rr:IndexSet"), ("rr:case", case_uri), ("rr:kind", _literal(kind))])
    )
    for order, index in enumerate(indexes, start=1):
        nodes.append(
            _node(
                _uri("case", case_id, "indexes", kind, str(order)),
                [
                    ("a", "rr:IndexMembership"),
                    ("rr:case", case_uri),
                    ("rr:indexSet", identifier),
                    ("rr:sentence", _sentence_uri(case_id, index)),
                    ("rr:ordinal", _integer(order)),
                ],
            )
        )
    return identifier


def write_turtle(cases: dict[str, dict[str, Any]]) -> str:
    """Project exactly seven source-bound review cases without raw documents."""
    if (
        not isinstance(cases, dict)
        or len(cases) != 7
        or any(not isinstance(case_id, str) for case_id in cases)
    ):
        raise ValueError("cases must contain exactly seven scifact IDs")
    nodes: list[str] = []
    run = _uri("run", "review-resolution")
    nodes.append(
        _node(
            run,
            [
                ("a", "rr:ReviewResolutionRun, prov:Activity"),
                ("rr:scope", _literal("SOURCE_BOUND_REVIEW_RESOLUTION_NO_AUTOMATIC_LABEL_PROMOTION")),
            ],
        )
    )
    for case_id in sorted(cases):
        case = _validate(case_id, cases[case_id])
        case_uri = _case_uri(case_id)
        nodes.append(
            _node(
                case_uri,
                [
                    ("a", "rr:Case, prov:Entity"),
                    ("rr:inRun", run),
                    ("rr:caseId", _literal(case_id)),
                    ("rr:sourceSha256", _literal(case["sourceSha256"])),
                    ("rr:historicalVerdict", _literal(case["historicalVerdict"])),
                    ("rr:scope", _literal(case["scope"])),
                ],
            )
        )
        all_indexes = sorted(set(case["originalIndices"]) | set(case["newIndices"]))
        for index in all_indexes:
            nodes.append(
                _node(
                    _sentence_uri(case_id, index),
                    [
                        ("a", "rr:SentenceReference"),
                        ("rr:case", case_uri),
                        ("rr:index", _integer(index)),
                    ],
                )
            )
        original = _index_set(nodes, case_id, "ORIGINAL", case["originalIndices"], case_uri)
        additional = _index_set(nodes, case_id, "ADDITIONAL", case["newIndices"], case_uri)
        decision = _uri("case", case_id, "decision")
        nodes.append(
            _node(
                decision,
                [
                    ("a", "rr:DecisionAudit"),
                    ("rr:case", case_uri),
                    ("rr:originalSet", original),
                    ("rr:additionalSet", additional),
                    ("rr:reviewDisposition", _literal(case["reviewDisposition"])),
                    ("rr:automatic", _boolean(False)),
                    ("rr:terminalState", _literal(case["terminalState"])),
                    ("rr:negativeControl", _literal(case["negativeControl"])),
                    ("rr:negativeControlPassed", _boolean(case["negativeControlPassed"])),
                ],
            )
        )
        for position, source in enumerate(case["externalSources"], start=1):
            source_uri = _uri("case", case_id, "external-source", str(position))
            nodes.append(
                _node(
                    source_uri,
                    [
                        ("a", "rr:ExternalFulltextSource, prov:Entity"),
                        ("rr:case", case_uri),
                        ("rr:url", "<" + source["url"] + ">"),
                        ("rr:sha256", _literal(source["sha256"])),
                        ("rr:locator", _literal(source["locator"])),
                    ],
                )
            )
            nodes.append(
                _node(
                    _uri("case", case_id, "source-use", str(position)),
                    [
                        ("a", "rr:ExternalSourceUse, prov:Usage"),
                        ("prov:activity", run),
                        ("prov:entity", source_uri),
                        ("rr:case", case_uri),
                        ("rr:role", _literal("FULLTEXT_REVIEW_PROVENANCE")),
                    ],
                )
            )
    return _PREFIX + chr(10).join(nodes)
