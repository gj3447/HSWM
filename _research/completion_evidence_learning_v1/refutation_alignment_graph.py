"""Deterministic RDF projection for refutation-alignment replay summaries."""

from __future__ import annotations

from decimal import Decimal
import json
import re
from typing import Any


_BASE = "urn:hswm:refutation-alignment:v1:"
_SHA = re.compile(r"^[0-9a-f]{64}$")
_UID = re.compile(r"^[a-z0-9][a-z0-9-]*$")
_BASE_FIELDS = {
    "sourceSha256", "analysisTrace", "judgeTrace", "historicalVerdict", "priorStatus",
    "disposition", "automatic", "nli",
}
_TARGET_FIELDS = {
    "witness", "gapFlag",
    "validatorReadIndices", "reopenedOutsideTop3", "nli", "repeat",
}
_OPTIONAL_DIAGNOSTICS = {"citedReferenceComplete", "reviewFlags"}
_FLAG = re.compile(r"^[A-Z][A-Z0-9_]*$")
_PREFIX = """@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix ra: <urn:hswm:refutation-alignment:v1:> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

"""


def _literal(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _integer(value: int) -> str:
    return f'"{value}"^^xsd:integer'


def _decimal(value: float) -> str:
    text = format(Decimal(str(value)), "f")
    if "." not in text:
        text += ".0"
    return f'"{text}"^^xsd:decimal'


def _boolean(value: bool) -> str:
    return '"true"^^xsd:boolean' if value else '"false"^^xsd:boolean'


def _uri(*parts: str) -> str:
    return "<" + _BASE + "/".join(parts) + ">"


def _node(subject: str, props: list[tuple[str, str]]) -> str:
    return subject + " " + (" ;" + chr(10) + "    ").join(f"{key} {value}" for key, value in props) + " ." + chr(10)


def _indexes(name: str, value: object) -> list[int]:
    if not isinstance(value, list) or len(value) != len(set(value)) or not all(type(i) is int and i >= 0 for i in value):
        raise ValueError(f"{name} must be unique non-negative indexes")
    return list(value)


def _digest(name: str, value: object) -> str:
    if not isinstance(value, str) or not _SHA.fullmatch(value):
        raise ValueError(f"{name} must be SHA-256")
    return value


def _validate_nli(value: object) -> dict[str, Any]:
    if not isinstance(value, dict) or not isinstance(value.get("status"), str) or type(value.get("calls")) is not int:
        raise ValueError("nli is invalid")
    status = value["status"]
    if status in {"NOT_RUN", "NOT_TARGETED"}:
        if value["calls"] != 0 or value.get("passes") is not False:
            raise ValueError("NOT_RUN NLI must have zero calls and no pass")
        return {"status": status, "calls": 0, "passes": False}
    if status not in {"NO_CITATION", "NO_MATCHED_CONTROL", "TRUNCATED", "SCORED"}:
        raise ValueError("unknown NLI status")
    if type(value.get("passes")) is not bool or value["calls"] not in {0, 1, 2}:
        raise ValueError("NLI calls or pass state invalid")
    checked = {"status": status, "calls": value["calls"], "passes": value["passes"]}
    for field in ("sourceIndices", "controlIndices"):
        checked[field] = _indexes(field, value.get(field, []))
    if "cited" in value:
        cited = value["cited"]
        if not isinstance(cited, dict) or not isinstance(cited.get("contradiction"), (int, float)) or type(cited.get("truncated")) is not bool:
            raise ValueError("cited NLI output invalid")
        checked["citedContradiction"] = float(cited["contradiction"])
        checked["citedTruncated"] = cited["truncated"]
    if "control" in value:
        control = value["control"]
        if not isinstance(control, dict) or not isinstance(control.get("contradiction"), (int, float)) or type(control.get("truncated")) is not bool:
            raise ValueError("control NLI output invalid")
        checked["controlContradiction"] = float(control["contradiction"])
        checked["controlTruncated"] = control["truncated"]
    if "margin" in value:
        checked["margin"] = float(value["margin"])
    return checked


def _validate_repeat(value: object) -> dict[str, Any]:
    if not isinstance(value, dict) or type(value.get("available")) is not bool or type(value.get("agreeVerdict")) is not bool:
        raise ValueError("repeat summary invalid")
    seeds = value.get("seeds")
    if not isinstance(seeds, list) or len(seeds) != 2:
        raise ValueError("repeat requires two seeds")
    output = []
    for seed in seeds:
        if not isinstance(seed, dict) or type(seed.get("seed")) is not int or not isinstance(seed.get("verdict"), str):
            raise ValueError("repeat seed invalid")
        trace = seed.get("traceSha256")
        if seed["verdict"] in {"INVALID_OUTPUT", "UNCONFIRMED_FAILURE"}:
            if trace is not None:
                raise ValueError("invalid repeat output cannot have a trace")
        elif not isinstance(trace, str) or not _SHA.fullmatch(trace):
            raise ValueError("repeat verdict requires trace SHA")
        output.append({"seed": seed["seed"], "verdict": seed["verdict"], "traceSha256": trace,
                       "indices": _indexes("repeat indices", seed.get("indices", []))})
    if len({seed["seed"] for seed in output}) != 2:
        raise ValueError("repeat seeds must differ")
    return {
        "available": value["available"],
        "agreeVerdict": value["agreeVerdict"],
        "passes": bool(value.get("passes", False)),
        "commonIndices": _indexes("commonIndices", value.get("commonIndices", [])),
        "seeds": output,
    }


def _validate_case(scope: str, uid: str, raw: object) -> dict[str, Any]:
    if scope not in {"development", "transfer"} or not _UID.fullmatch(uid):
        raise ValueError("scope or case ID invalid")
    if not isinstance(raw, dict):
        raise ValueError("case fields do not match alignment whitelist")
    allowed = _BASE_FIELDS | _TARGET_FIELDS | _OPTIONAL_DIAGNOSTICS | {"gold", "referenceLabel"}
    if set(raw) - allowed or (("gold" in raw) == ("referenceLabel" in raw)):
        raise ValueError("case fields do not match alignment whitelist")
    case = dict(raw)
    for field in ("sourceSha256", "analysisTrace", "judgeTrace"):
        case[field] = _digest(field, case[field])
    if case["historicalVerdict"] not in {"SUPPORTED", "REFUTED", "INSUFFICIENT"}:
        raise ValueError("historical verdict invalid")
    case["referenceLabel"] = case.pop("gold", case.get("referenceLabel"))
    if case["referenceLabel"] not in {"SUPPORTED", "REFUTED", "INSUFFICIENT"}:
        raise ValueError("reference label invalid")
    if case["priorStatus"] not in {"REFUTED", "INSUFFICIENT", "REVIEW_REQUIRED", "NOT_APPLICABLE"}:
        raise ValueError("prior status invalid")
    if case["disposition"] not in {
        "VERIFIED_SOURCE_CONTRADICTION", "MODEL_AND_REPEAT_REVIEW_CANDIDATE",
        "REPEATED_CITATION_REVIEW", "HOLD_MISSING_COMPONENT", "REVIEW_RELATION_OR_SCOPE", "NOT_A_REFUTATION",
    }:
        raise ValueError("disposition invalid")
    if type(case["automatic"]) is not bool:
        raise ValueError("automatic status invalid")
    case["nli"] = _validate_nli(case["nli"])
    reference_complete = case.get("citedReferenceComplete")
    if reference_complete is not None and type(reference_complete) is not bool:
        raise ValueError("citedReferenceComplete must be boolean or null")
    flags = case.get("reviewFlags", [])
    if not isinstance(flags, list) or len(set(flags)) != len(flags) or not all(isinstance(flag, str) and _FLAG.fullmatch(flag) for flag in flags):
        raise ValueError("reviewFlags must be unique uppercase diagnostic codes")
    case["citedReferenceComplete"] = reference_complete
    case["reviewFlags"] = list(flags)
    if case["historicalVerdict"] != "REFUTED":
        if set(raw) - _BASE_FIELDS - _OPTIONAL_DIAGNOSTICS - {"gold", "referenceLabel"} or case["disposition"] != "NOT_A_REFUTATION" or case["automatic"] or case["nli"]["status"] != "NOT_TARGETED":
            raise ValueError("non-refutation projection must remain not targeted")
        return {**case, "witness": None, "repeat": None, "gapFlag": False,
                "validatorReadIndices": [], "reopenedOutsideTop3": []}
    if not _TARGET_FIELDS <= set(raw) or type(case["gapFlag"]) is not bool:
        raise ValueError("historical refutation requires target fields")
    case["validatorReadIndices"] = _indexes("validatorReadIndices", case["validatorReadIndices"])
    case["reopenedOutsideTop3"] = _indexes("reopenedOutsideTop3", case["reopenedOutsideTop3"])
    witness = case["witness"]
    if not isinstance(witness, dict) or witness.get("status") not in {"VERIFIED", "REVIEW"} or not isinstance(witness.get("reason"), str):
        raise ValueError("witness invalid")
    case["witness"] = {
        "status": witness["status"], "reason": witness["reason"], "family": witness.get("family"),
        "indices": _indexes("witness indices", witness.get("indices", [])),
    }
    case["repeat"] = _validate_repeat(case["repeat"])
    if case["disposition"] == "VERIFIED_SOURCE_CONTRADICTION":
        if not case["automatic"] or case["witness"]["status"] != "VERIFIED":
            raise ValueError("only a verified witness can issue source contradiction")
    elif case["automatic"]:
        raise ValueError("automatic flag requires verified source contradiction")
    if case["disposition"] == "MODEL_AND_REPEAT_REVIEW_CANDIDATE":
        if not (case["nli"]["passes"] and case["repeat"]["passes"] and not case["gapFlag"] and not case["automatic"]):
            raise ValueError("joint review candidate requires passing NLI/repeat without gap or automation")
    if case["disposition"] == "REPEATED_CITATION_REVIEW":
        if not (case["repeat"]["passes"] and not case["gapFlag"] and not case["automatic"]):
            raise ValueError("repeated citation review requires passing repeat without gap or automation")
    return case


def _case_uri(scope: str, uid: str) -> str:
    return _uri("cohort", scope, "case", uid)


def _sentence_uri(scope: str, uid: str, index: int) -> str:
    return _uri("cohort", scope, "case", uid, "sentence", str(index))


def _membership(nodes: list[str], scope: str, uid: str, kind: str, indexes: list[int], case_uri: str) -> str:
    bundle = _uri("cohort", scope, "case", uid, kind)
    nodes.append(_node(bundle, [("a", "ra:IndexSet"), ("ra:case", case_uri), ("ra:kind", _literal(kind))]))
    for order, index in enumerate(indexes, start=1):
        nodes.append(_node(_uri("cohort", scope, "case", uid, kind, str(order)), [
            ("a", "ra:IndexMembership"), ("ra:case", case_uri), ("ra:indexSet", bundle),
            ("ra:sentence", _sentence_uri(scope, uid, index)), ("ra:ordinal", _integer(order)),
        ]))
    return bundle


def write_turtle(cohorts: dict[str, dict[str, dict[str, Any]]]) -> str:
    """Write a deterministic no-text RDF projection of alignment replay output."""
    if not isinstance(cohorts, dict) or set(cohorts) - {"development", "transfer"} or not cohorts:
        raise ValueError("cohorts must contain development and/or transfer")
    nodes: list[str] = []
    for scope in sorted(cohorts):
        if not isinstance(cohorts[scope], dict):
            raise ValueError("cohort must map case IDs to records")
        cohort_uri = _uri("cohort", scope)
        nodes.append(_node(cohort_uri, [("a", "ra:Cohort"), ("ra:scope", _literal(scope))]))
        for uid in sorted(cohorts[scope]):
            case = _validate_case(scope, uid, cohorts[scope][uid])
            case_uri = _case_uri(scope, uid)
            nodes.append(_node(case_uri, [
                ("a", "ra:Case, prov:Entity"), ("ra:inCohort", cohort_uri), ("ra:caseId", _literal(uid)),
                ("ra:sourceSha256", _literal(case["sourceSha256"])), ("ra:analysisTraceSha256", _literal(case["analysisTrace"])),
                ("ra:judgeTraceSha256", _literal(case["judgeTrace"])), ("ra:referenceLabel", _literal(case["referenceLabel"])),
                ("ra:historicalVerdict", _literal(case["historicalVerdict"])), ("ra:priorStatus", _literal(case["priorStatus"])),
                ("ra:citedReferenceComplete", _boolean(case["citedReferenceComplete"]) if case["citedReferenceComplete"] is not None else "ra:NoReference"),
                *[("ra:reviewFlag", _literal(flag)) for flag in case["reviewFlags"]],
            ]))
            all_indexes = sorted(set(case["validatorReadIndices"]) | set(case["reopenedOutsideTop3"]) |
                                 set(case["nli"].get("sourceIndices", [])) | set(case["nli"].get("controlIndices", [])) |
                                 (set(case["witness"]["indices"]) if case["witness"] else set()) |
                                 (set(case["repeat"]["commonIndices"]) if case["repeat"] else set()))
            for index in all_indexes:
                nodes.append(_node(_sentence_uri(scope, uid, index), [
                    ("a", "ra:SentenceReference"), ("ra:case", case_uri), ("ra:index", _integer(index)),
                ]))
            witness_uri = None
            if case["witness"]:
                witness_uri = _uri("cohort", scope, "case", uid, "witness")
                nodes.append(_node(witness_uri, [
                    ("a", "ra:Witness"), ("ra:case", case_uri), ("ra:status", _literal(case["witness"]["status"])),
                    ("ra:reason", _literal(case["witness"]["reason"])),
                    ("ra:family", _literal(case["witness"]["family"] or "NONE")),
                ]))
                witness_set = _membership(nodes, scope, uid, "witness", case["witness"]["indices"], case_uri)
                nodes.append(_node(_uri("cohort", scope, "case", uid, "witness-link"), [
                    ("a", "ra:WitnessSelection"), ("ra:witness", witness_uri), ("ra:indexSet", witness_set),
                ]))
            nli_uri = _uri("cohort", scope, "case", uid, "nli")
            nli_props = [
                ("a", "ra:NliEvaluation"), ("ra:case", case_uri), ("ra:status", _literal(case["nli"]["status"])),
                ("ra:calls", _integer(case["nli"]["calls"])), ("ra:passes", _boolean(case["nli"]["passes"])),
            ]
            for field, predicate in (("citedContradiction", "ra:citedContradiction"), ("controlContradiction", "ra:controlContradiction"), ("margin", "ra:contradictionDelta")):
                if field in case["nli"]:
                    nli_props.append((predicate, _decimal(case["nli"][field])))
            for field, predicate in (("citedTruncated", "ra:citedTruncated"), ("controlTruncated", "ra:controlTruncated")):
                if field in case["nli"]:
                    nli_props.append((predicate, _boolean(case["nli"][field])))
            nodes.append(_node(nli_uri, nli_props))
            for kind, indexes in (("nli-cited", case["nli"].get("sourceIndices", [])), ("nli-control", case["nli"].get("controlIndices", []))):
                index_set = _membership(nodes, scope, uid, kind, indexes, case_uri)
                nodes.append(_node(_uri("cohort", scope, "case", uid, kind, "link"), [
                    ("a", "ra:NliSelection"), ("ra:nli", nli_uri), ("ra:indexSet", index_set),
                ]))
            repeat_uri = None
            if case["repeat"]:
                repeat_uri = _uri("cohort", scope, "case", uid, "repeat")
                nodes.append(_node(repeat_uri, [
                    ("a", "ra:RepeatSummary"), ("ra:case", case_uri), ("ra:available", _boolean(case["repeat"]["available"])),
                    ("ra:agreeVerdict", _boolean(case["repeat"]["agreeVerdict"])), ("ra:passes", _boolean(case["repeat"]["passes"])),
                ]))
                common_set = _membership(nodes, scope, uid, "repeat-common", case["repeat"]["commonIndices"], case_uri)
                nodes.append(_node(_uri("cohort", scope, "case", uid, "repeat-common-link"), [
                    ("a", "ra:RepeatSelection"), ("ra:repeat", repeat_uri), ("ra:indexSet", common_set),
                ]))
                for seed in case["repeat"]["seeds"]:
                    nodes.append(_node(_uri("cohort", scope, "case", uid, "repeat", str(seed["seed"])), [
                        ("a", "ra:RepeatVote"), ("ra:repeat", repeat_uri), ("ra:seed", _integer(seed["seed"])),
                        ("ra:verdict", _literal(seed["verdict"])),
                        ("ra:traceSha256", _literal(seed["traceSha256"]) if seed["traceSha256"] else "ra:NoTrace"),
                    ]))
            decision = [
                ("a", "ra:DecisionAudit"), ("ra:case", case_uri), ("ra:nli", nli_uri),
                ("ra:gapFlag", _boolean(case["gapFlag"])), ("ra:automatic", _boolean(case["automatic"])),
                ("ra:disposition", _literal(case["disposition"])),
            ]
            if witness_uri:
                decision.append(("ra:witness", witness_uri))
            if repeat_uri:
                decision.append(("ra:repeat", repeat_uri))
                decision.append(("ra:validatorSet", _membership(nodes, scope, uid, "validator", case["validatorReadIndices"], case_uri)))
                decision.append(("ra:reopenedSet", _membership(nodes, scope, uid, "reopened", case["reopenedOutsideTop3"], case_uri)))
            nodes.append(_node(_uri("cohort", scope, "case", uid, "decision"), decision))
    return _PREFIX + chr(10).join(nodes)
