"""Source-bound subclaim review records with no automatic refutation transition."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

_SHA = re.compile(r"^[0-9a-f]{64}$")
_ID = re.compile(r"^[a-z][a-z0-9-]*$")
_RECORD_FIELDS = frozenset(
    {
        "claim_sha256",
        "source_sha256",
        "subclaims",
        "or_alternatives",
        "counterexamples",
    }
)
_SUBCLAIM_FIELDS = frozenset(
    {
        "id",
        "claim_span",
        "citations",
        "direction",
        "role_digest",
        "scope_digest",
    }
)
_SPAN_FIELDS = frozenset({"start", "end", "sha256"})
_CITATION_FIELDS = frozenset({"sentence_index", "sha256"})
_COUNTEREXAMPLE_FIELDS = frozenset({"kind", "subclaim_ids"})
_ANNOTATIONS = Path(__file__).with_name("subclaim_scope_annotations.v1.json")


def _digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _need_digest(name: str, value: object) -> str:
    if not isinstance(value, str) or not _SHA.fullmatch(value):
        raise ValueError(f"{name} must be SHA-256")
    return value


def _source_sentences(source_bytes: bytes) -> list[str]:
    try:
        source = json.loads(source_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("source must be UTF-8 JSON") from error
    rows = source.get("sentences") if isinstance(source, dict) else None
    if not isinstance(rows, list):
        raise TypeError("source sentences must be an array")
    sentences = []
    for expected, row in enumerate(rows):
        if not isinstance(row, dict) or row.get("index") != expected or not isinstance(row.get("text"), str):
            raise ValueError("source sentence numbering invalid")
        sentences.append(row["text"])
    return sentences


def _span(claim: str, value: object) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != _SPAN_FIELDS:
        raise ValueError("claim span fields invalid")
    start, end = value.get("start"), value.get("end")
    if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(claim):
        raise ValueError("claim span bounds invalid")
    actual = _digest(claim[start:end].encode("utf-8"))
    if value.get("sha256") != actual:
        raise ValueError("claim span digest mismatch")
    return {"start": start, "end": end, "sha256": actual}


def _subclaim(claim: str, sentences: list[str], raw: object) -> dict[str, Any]:
    if not isinstance(raw, dict) or set(raw) != _SUBCLAIM_FIELDS:
        raise ValueError("subclaim fields invalid")
    identifier = raw.get("id")
    if not isinstance(identifier, str) or not _ID.fullmatch(identifier):
        raise ValueError("subclaim ID invalid")
    if raw.get("direction") not in {"OPPOSES", "LIMITS"}:
        raise ValueError("subclaim direction invalid")
    citations = raw.get("citations")
    if not isinstance(citations, list) or not citations or len(citations) > 5:
        raise ValueError("subclaim citations invalid")
    checked = []
    seen = set()
    for citation in citations:
        if not isinstance(citation, dict) or set(citation) != _CITATION_FIELDS:
            raise ValueError("citation fields invalid")
        index = citation.get("sentence_index")
        if type(index) is not int or not 0 <= index < len(sentences) or index in seen:
            raise ValueError("citation index invalid")
        actual = _digest(sentences[index].encode("utf-8"))
        if citation.get("sha256") != actual:
            raise ValueError("citation digest mismatch")
        seen.add(index)
        checked.append({"sentence_index": index, "sha256": actual})
    return {
        "id": identifier,
        "claim_span": _span(claim, raw["claim_span"]),
        "citations": checked,
        "direction": raw["direction"],
        "role_digest": _need_digest("role_digest", raw.get("role_digest")),
        "scope_digest": _need_digest("scope_digest", raw.get("scope_digest")),
    }


def review_subclaim_scope(claim_bytes: bytes, source_bytes: bytes, record: dict[str, Any]) -> dict[str, Any]:
    """Validate a narrow annotation record and stop at human scope review."""
    if (
        not isinstance(claim_bytes, bytes)
        or not isinstance(source_bytes, bytes)
        or not isinstance(record, dict)
    ):
        raise TypeError("claim, source, and record types invalid")
    try:
        claim = claim_bytes.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ValueError("claim must be UTF-8") from error
    if set(record) != _RECORD_FIELDS:
        raise ValueError("record fields invalid")
    if record.get("claim_sha256") != _digest(claim_bytes) or record.get("source_sha256") != _digest(
        source_bytes
    ):
        raise ValueError("claim or source digest mismatch")
    sentences = _source_sentences(source_bytes)
    raw_subclaims = record.get("subclaims")
    if not isinstance(raw_subclaims, list) or not raw_subclaims:
        raise ValueError("subclaims missing")
    subclaims = [_subclaim(claim, sentences, raw) for raw in raw_subclaims]
    identifiers = {subclaim["id"] for subclaim in subclaims}
    if len(identifiers) != len(subclaims):
        raise ValueError("subclaim IDs must be unique")
    alternatives = record.get("or_alternatives")
    if not isinstance(alternatives, list) or not alternatives:
        raise ValueError("OR alternatives missing")
    checked_alternatives = []
    for alternative in alternatives:
        if not isinstance(alternative, list) or not alternative or len(set(alternative)) != len(alternative):
            raise ValueError("OR alternative invalid")
        if not all(isinstance(identifier, str) and identifier in identifiers for identifier in alternative):
            raise ValueError("OR alternative references unknown subclaim")
        checked_alternatives.append(list(alternative))
    counterexamples = record.get("counterexamples")
    if not isinstance(counterexamples, list):
        raise TypeError("counterexamples invalid")
    checked_counterexamples = []
    for counterexample in counterexamples:
        if not isinstance(counterexample, dict) or set(counterexample) != _COUNTEREXAMPLE_FIELDS:
            raise ValueError("counterexample fields invalid")
        kind, related = counterexample.get("kind"), counterexample.get("subclaim_ids")
        if (
            not isinstance(kind, str)
            or not _ID.fullmatch(kind)
            or not isinstance(related, list)
            or not related
        ):
            raise ValueError("counterexample content invalid")
        if len(set(related)) != len(related) or not all(identifier in identifiers for identifier in related):
            raise ValueError("counterexample references unknown subclaim")
        checked_counterexamples.append({"kind": kind, "subclaim_ids": list(related)})
    return {
        "status": "REVIEW_REQUIRED",
        "reason": "SOURCE_BOUND_SUBCLAIM_SCOPE_REQUIRES_HUMAN_REVIEW",
        "automatic_refutation": False,
        "transition": "STOP_FOR_HUMAN_SCOPE_REVIEW",
        "claim_sha256": _digest(claim_bytes),
        "source_sha256": _digest(source_bytes),
        "subclaims": subclaims,
        "or_alternatives": checked_alternatives,
        "counterexamples": checked_counterexamples,
        "verification_scope": "DIGEST_INDEX_SPAN_AND_OR_REFERENCE_BINDING_ONLY",
    }


def _load_annotations() -> list[dict[str, Any]]:
    data = json.loads(_ANNOTATIONS.read_text(encoding="utf-8"))
    if data.get("schema") != "hswm-subclaim-scope-annotations/v1" or not isinstance(
        data.get("annotations"), list
    ):
        raise ValueError("annotation metadata invalid")
    return data["annotations"]


def resolve_reviewed_subclaim(question: str, sentences: list[str], source_sha: str) -> dict[str, Any]:
    """Resolve one reviewed local conclusion only when every source binding matches."""
    if (
        not isinstance(question, str)
        or not isinstance(sentences, list)
        or not all(isinstance(sentence, str) for sentence in sentences)
    ):
        return {
            "status": "HOLD",
            "reason": "API_INPUT_INVALID",
            "conclusion": "INSUFFICIENT",
            "automatic_refutation": False,
            "indices": [],
        }
    if not isinstance(source_sha, str) or not _SHA.fullmatch(source_sha):
        return {
            "status": "HOLD",
            "reason": "SOURCE_DIGEST_INVALID",
            "conclusion": "INSUFFICIENT",
            "automatic_refutation": False,
            "indices": [],
        }
    question_sha = _digest(question.encode("utf-8"))
    annotations = [
        item
        for item in _load_annotations()
        if item.get("source_sha256") == source_sha and item.get("question_sha256") == question_sha
    ]
    if len(annotations) != 1:
        return {
            "status": "HOLD",
            "reason": "NO_UNIQUE_REVIEWED_ANNOTATION",
            "conclusion": "INSUFFICIENT",
            "automatic_refutation": False,
            "indices": [],
        }
    annotation = annotations[0]
    try:
        vector = json.dumps(sentences, ensure_ascii=False, separators=(",", ":")).encode()
        if _digest(vector) != annotation["sentence_vector_sha256"]:
            raise ValueError("sentence sequence changed")
        spans = [_span(question, value) for value in annotation["claim_spans"]]
        citations = []
        for citation in annotation["citations"]:
            index = citation["sentence_index"]
            if type(index) is not int or not 0 <= index < len(sentences):
                raise ValueError("citation index invalid")
            actual = _digest(sentences[index].encode("utf-8"))
            if citation.get("sha256") != actual:
                raise ValueError("citation digest mismatch")
            citations.append({"sentence_index": index, "sha256": actual})
        if not citations or len({item["sentence_index"] for item in citations}) != len(citations):
            raise ValueError("citation set invalid")
        alternatives = annotation["or_alternatives"]
        counterexamples = annotation["counterexamples"]
        if not isinstance(alternatives, list) or not isinstance(counterexamples, list):
            raise TypeError("annotation branch data invalid")
        parts = annotation["evidence_parts"]
        identifiers = {part["id"] for part in parts}
        if len(identifiers) != len(parts) or [part["span"] for part in parts] != spans:
            raise ValueError("reviewed units have inconsistent identities")
        allowed = {x["sentence_index"] for x in citations}
        for part in parts:
            if part["relation"] not in {
                "OPPOSES_LOCAL",
                "CONDITION_DEPENDENT",
                "UNTESTED",
                "COUNTEREXAMPLE_IN_SCOPE",
                "SHARED_PREDICATE",
            }:
                raise ValueError("unknown review relation")
            recorded = part["citations"]
            if not set(recorded) <= allowed or bool(recorded) != (
                part["relation"] in {"OPPOSES_LOCAL", "COUNTEREXAMPLE_IN_SCOPE"}
            ):
                raise ValueError("unbound evidence role")
        if any(not set(branch) <= identifiers for branch in alternatives):
            raise ValueError("unknown alternative")
        if any(not set(item["subclaim_ids"]) <= identifiers for item in counterexamples):
            raise ValueError("unknown counterexample")
    except (KeyError, TypeError, ValueError):
        return {
            "status": "HOLD",
            "reason": "ANNOTATION_BINDING_MISMATCH",
            "conclusion": "INSUFFICIENT",
            "automatic_refutation": False,
            "indices": [],
        }
    return {
        "status": "REVIEW_REQUIRED",
        "reason": "REVIEWED_LOCAL_CONCLUSION_WITH_REMAINING_SCOPE_CONDITIONS",
        "conclusion": annotation["local_conclusion"],
        "automatic_refutation": False,
        "case_id": annotation["case_id"],
        "source_sha256": source_sha,
        "claim_spans": spans,
        "evidence_parts": parts,
        "indices": [item["sentence_index"] for item in citations],
        "citation_sha256": [item["sha256"] for item in citations],
        "or_alternatives": alternatives,
        "counterexamples": counterexamples,
        "remaining_conditions": annotation["remaining_conditions"],
        "transition": "STOP_FOR_HUMAN_SCOPE_REVIEW",
    }
