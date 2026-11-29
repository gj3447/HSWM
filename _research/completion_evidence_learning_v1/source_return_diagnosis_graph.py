"""Deterministic RDF projection of the exposed source-return diagnosis replay."""

from __future__ import annotations

from decimal import Decimal
import json
from typing import Any


_BASE = "urn:hswm:source-return-diagnosis:v1:"
_PREFIX = """@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sr: <urn:hswm:source-return-diagnosis:v1:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

"""
_PREDECLARED = {
    "source_only",
    "summary_return",
    "challenger",
    "challenger_no_obs",
    "archived_second_stage",
}


def _literal(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _integer(value: int) -> str:
    return f'"{value}"^^xsd:integer'


def _boolean(value: bool) -> str:
    return '"true"^^xsd:boolean' if value else '"false"^^xsd:boolean'


def _decimal(value: float) -> str:
    rendered = format(Decimal(str(value)), "f")
    if "." not in rendered:
        rendered += ".0"
    return f'"{rendered}"^^xsd:decimal'


def _uri(*parts: str) -> str:
    return "<" + _BASE + "/".join(parts) + ">"


def _node(subject: str, properties: list[tuple[str, str]]) -> str:
    separator = " ;" + chr(10) + "    "
    return subject + " " + separator.join(f"{predicate} {value}" for predicate, value in properties) + " ." + chr(10)


def _status(value: bool | None) -> str:
    if value is None:
        return "NOT_APPLICABLE"
    return "PASS" if value else "FAIL"


def _case_uri(case_id: str) -> str:
    return _uri("case", case_id)


def _sentence_uri(case_id: str, index: int) -> str:
    return _uri("case", case_id, "sentence", str(index))


def _arm_uri(case_id: str, arm: str) -> str:
    return _uri("case", case_id, "arm", arm)


def _reason(row: dict[str, Any], arm: str) -> str:
    return str(row.get("reason", {}).get(arm, "not_available"))


def write_turtle(cases: dict[str, dict[str, Any]], aggregate: dict[str, Any]) -> str:
    """Project replay output into deterministic Turtle without source text."""
    nodes: list[str] = []
    run = _uri("run", "source-return-exposed-development")
    nodes.append(_node(run, [
        ("a", "sr:DiagnosisRun"),
        ("sr:contract", _literal("hswm-source-return-diagnosis-graph/v1")),
        ("sr:observationVersion", _literal("2026-11-29")),
        ("sr:cohort", _integer(int(aggregate["cohort"]))),
        ("sr:eligible", _integer(int(aggregate["eligible"]))),
        ("sr:withoutReference", _integer(int(aggregate["withoutReference"]))),
        ("sr:decision", _literal(str(aggregate["decision"]))),
        ("sr:newModelCalls", _integer(int(aggregate["newModelCalls"]))),
        ("sr:projectionBoundary", _literal("EXPOSED_DEVELOPMENT_REPLAY; NOT_NEW_MODEL_EXECUTION_OR_EFFICACY_ESTIMATE")),
        ("prov:wasDerivedFrom", _uri("receipt", "a37042dff16a227c9899709ed392809a3d8eba36175c3d79b39d81cb421f4e77")),
        ("prov:wasDerivedFrom", _uri("receipt", "8b9b15f9b6b3f1380db447c8201348a05f48021c77c4a0407e957b2f0c23120f")),
    ]))
    nodes.append(_node(_uri("receipt", "a37042dff16a227c9899709ed392809a3d8eba36175c3d79b39d81cb421f4e77"), [
        ("a", "prov:Entity"),
        ("sr:receiptSha256", _literal("a37042dff16a227c9899709ed392809a3d8eba36175c3d79b39d81cb421f4e77")),
        ("sr:sourcePath", _literal("_research/completion_evidence_learning_v1/receipts/a37042dff16a227c9899709ed392809a3d8eba36175c3d79b39d81cb421f4e77.json")),
    ]))
    nodes.append(_node(_uri("receipt", "8b9b15f9b6b3f1380db447c8201348a05f48021c77c4a0407e957b2f0c23120f"), [
        ("a", "prov:Entity"),
        ("sr:receiptSha256", _literal("8b9b15f9b6b3f1380db447c8201348a05f48021c77c4a0407e957b2f0c23120f")),
        ("sr:sourcePath", _literal("_research/completion_evidence_learning_v1/receipts/8b9b15f9b6b3f1380db447c8201348a05f48021c77c4a0407e957b2f0c23120f.json")),
    ]))
    for case_id in sorted(cases):
        case = cases[case_id]
        case_uri = _case_uri(case_id)
        nodes.append(_node(case_uri, [
            ("a", "sr:Case"),
            ("sr:inRun", run),
            ("sr:caseId", _literal(case_id)),
            ("sr:documentId", _integer(int(case["documentId"]))),
            ("sr:sourceSha256", _literal(case["sourceSha256"])),
            ("sr:analysisTraceSha256", _literal(case["analysisTrace"])),
            ("sr:judgeTraceSha256", _literal(case["judgeTrace"])),
        ]))
        for row in sorted(case["baselineTrace"]["sentences"], key=lambda value: value["index"]):
            index = int(row["index"])
            nodes.append(_node(_sentence_uri(case_id, index), [
                ("a", "sr:Sentence"),
                ("sr:case", case_uri),
                ("sr:index", _integer(index)),
                ("sr:sentenceSha256", _literal(row["sentence_sha256"])),
                ("sr:bm25Rank", _integer(int(row["rank"]))),
                ("sr:bm25Score", _decimal(float(row["score"]))),
                ("sr:sourceOnlyReason", _literal(_reason(row, "source_only"))),
                ("sr:summaryReturnReason", _literal(_reason(row, "summary_return"))),
                ("sr:anchorPosition", _integer(int(row["anchor_position"])) if row["anchor_position"] is not None else "sr:NoAnchor"),
            ]))
        for set_order, indexes in enumerate(case["referenceGroups"], start=1):
            set_uri = _uri("case", case_id, "rationale", str(set_order))
            nodes.append(_node(set_uri, [
                ("a", "sr:RationaleSet"),
                ("sr:case", case_uri),
                ("sr:ordinal", _integer(set_order)),
            ]))
            for order, index in enumerate(indexes, start=1):
                nodes.append(_node(_uri("case", case_id, "rationale", str(set_order), "member", str(order)), [
                    ("a", "sr:RationaleMembership"),
                    ("sr:case", case_uri),
                    ("sr:rationaleSet", set_uri),
                    ("sr:sentence", _sentence_uri(case_id, int(index))),
                    ("sr:ordinal", _integer(order)),
                ]))
        for arm in sorted(case["selections"]):
            arm_uri = _arm_uri(case_id, arm)
            posthoc = arm not in _PREDECLARED
            nodes.append(_node(arm_uri, [
                ("a", "sr:ArmEvaluation"),
                ("sr:case", case_uri),
                ("sr:armName", _literal(arm)),
                ("sr:scope", "sr:Posthoc" if posthoc else "sr:Predeclared"),
                ("sr:status", _literal(_status(case["complete"].get(arm)))),
                ("sr:interpretationStatus", _literal("POSTHOC_OBSERVED" if posthoc else "PREDECLARED_OBSERVED")),
            ]))
            for order, index in enumerate(case["selections"][arm], start=1):
                nodes.append(_node(_uri("case", case_id, "arm", arm, "selection", str(order)), [
                    ("a", "sr:ArmSelection"),
                    ("sr:case", case_uri),
                    ("sr:arm", arm_uri),
                    ("sr:sentence", _sentence_uri(case_id, int(index))),
                    ("sr:selectionOrder", _integer(order)),
                ]))
        diagnosis = case["diagnosis"]
        posthoc_uri = _uri("case", case_id, "posthoc")
        posthoc_properties = [
            ("a", "sr:PosthocAnalysis"),
            ("sr:case", case_uri),
            ("sr:status", _literal("POSTHOC_ORACLE_ONLY")),
            ("sr:expandedPoolOracleAt3", _boolean(bool(diagnosis["expandedPoolOracleAt3"])) if diagnosis["expandedPoolOracleAt3"] is not None else "sr:NoReference"),
            ("sr:unionOracleAt3", _boolean(bool(diagnosis["unionOracleAt3"])) if diagnosis["unionOracleAt3"] is not None else "sr:NoReference"),
        ]
        if "matchedDepthOracleAt3" in diagnosis:
            value = diagnosis["matchedDepthOracleAt3"]
            posthoc_properties.append(("sr:matchedDepthOracleAt3", _boolean(bool(value)) if value is not None else "sr:NoReference"))
        nodes.append(_node(posthoc_uri, posthoc_properties))
        for pool_name in ("expandedPool", "matchedDepthPool"):
            for order, index in enumerate(diagnosis.get(pool_name, []), start=1):
                nodes.append(_node(_uri("case", case_id, "posthoc", pool_name, str(order)), [
                    ("a", "sr:PosthocPoolMembership"),
                    ("sr:case", case_uri),
                    ("sr:analysis", posthoc_uri),
                    ("sr:poolKind", _literal(pool_name)),
                    ("sr:sentence", _sentence_uri(case_id, int(index))),
                    ("sr:selectionOrder", _integer(order)),
                ]))
    return _PREFIX + chr(10).join(nodes)
