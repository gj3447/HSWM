"""A bounded verifier for directly cited source contradictions.

The verifier reads only caller-provided UTF-8 source bytes and a typed
certificate.  It does not read SciFact labels, rationale sets, held-out data,
or model scores.  It recognizes a deliberately narrow direct-negation grammar.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any


_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_TOKENS = re.compile(r"[a-z0-9]+")
_POLARITIES = {"AFFIRMS", "DENIES"}
_CERTIFICATE_FIELDS = frozenset({"sourceSha256", "indices"})
_SCOPE = "DIRECT_SAME_VERSION_SAME_TOKEN_SEQUENCE_POLARITY_OR_EXCLUSION_ONLY"
_AUXILIARIES = {"do", "does", "did", "is", "are", "was", "were"}
_PRESENT_AUXILIARIES = {"do", "does", "is", "are"}
_PAST_AUXILIARIES = {"did", "was", "were"}
_QUALIFIERS = {
    "always", "all", "may", "might", "could", "would", "can", "possibly",
    "likely", "hypothesis", "hypothetical", "if", "unless", "suggest",
    "suggests", "possible", "whether", "claimed", "claim", "think", "thinks", "believed",
    "reported", "reports", "said", "assumed", "assumes", "denied", "denies", "evidence",
    "and", "or", "but", "only", "exactly", "sometimes", "necessarily", "because",
}
_NUMERIC_OR_COMPARATOR = re.compile(r"(?:[<>]=?|≤|≥|[+-]?\d+\.\d+|[+-]\d+|%)")


def _sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _tokens(value: str) -> list[str]:
    return _TOKENS.findall(value.lower())


def _result(
    status: str,
    reason: str,
    historical_verdict: str,
    checked_indices: list[int],
    quote_hashes: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "status": status,
        "reason": reason,
        "checked_indices": checked_indices,
        "checked_quote_sha256": quote_hashes or [],
        "recorded_historical_verdict": historical_verdict,
        "evaluation_scope": _SCOPE,
    }


def _parse_source(source_bytes: bytes) -> tuple[list[str] | None, str | None]:
    try:
        value = json.loads(source_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, "SOURCE_BYTES_INVALID"
    if not isinstance(value, dict) or not isinstance(value.get("sentences"), list):
        return None, "SOURCE_SCHEMA_INVALID"
    sentences: list[str] = []
    for expected_index, row in enumerate(value["sentences"]):
        if isinstance(row, str):
            index, text = expected_index, row
        elif isinstance(row, dict):
            index, text = row.get("index"), row.get("text")
        else:
            return None, "SOURCE_SENTENCE_SCHEMA_INVALID"
        if type(index) is not int or index != expected_index or not isinstance(text, str) or not text.strip():
            return None, "SOURCE_SENTENCE_SCHEMA_INVALID"
        sentences.append(text)
    return sentences, None


def _parse_certificate(
    source_bytes: bytes,
    sentences: list[str],
    certificate: object,
) -> tuple[list[int], str | None]:
    if not isinstance(certificate, dict) or set(certificate) != _CERTIFICATE_FIELDS:
        return [], "CERTIFICATE_SCHEMA_INVALID"
    if certificate.get("sourceSha256") != _sha256(source_bytes):
        return [], "SOURCE_SHA256_MISMATCH"
    indexes = certificate.get("indices")
    if not isinstance(indexes, list) or not indexes or len(indexes) > 5:
        return [], "CERTIFICATE_CITATIONS_INVALID"
    for index in indexes:
        if type(index) is not int or index < 0 or index >= len(sentences):
            return [], "CITATION_INDEX_OUT_OF_RANGE"
    if len(set(indexes)) != len(indexes):
        return [], "CERTIFICATE_CITATION_DUPLICATE"
    return list(indexes), None


def _proposition(text: str) -> tuple[list[str], str | None, str | None]:
    """Normalize one simple statement, preserving polarity and tense."""
    if any(mark in text for mark in ('"', "'", "“", "”", "‘", "’", ";", ":")):
        return [], None, "QUOTED_OR_EMBEDDED_STATEMENT_REQUIRES_REVIEW"
    if _NUMERIC_OR_COMPARATOR.search(text):
        return [], None, "NUMERIC_OR_COMPARATOR_EXPRESSION_REQUIRES_REVIEW"
    tokens = _tokens(text)
    if not tokens:
        return [], None, "EMPTY_STATEMENT"
    if sum(t in _AUXILIARIES for t in tokens) != 1:
        return [], None, "SINGLE_CLAUSE_NOT_BOUND_REQUIRES_REVIEW"
    tense = (
        "PAST" if any(token in _PAST_AUXILIARIES for token in tokens)
        else "PRESENT" if any(token in _PRESENT_AUXILIARIES for token in tokens)
        else None
    )
    if tense is None:
        return [], None, "TENSE_NOT_EXPLICIT_REQUIRES_REVIEW"
    if any(token in _QUALIFIERS for token in tokens):
        return [], None, "QUALIFIED_NEGATION_REQUIRES_REVIEW" if "not" in tokens else "QUALIFIED_ASSERTION_REQUIRES_REVIEW"
    membership = re.fullmatch(r"(.+?) (is|are|was|were) (excluded from|included in|not included in|a member of|not a member of) (.+)", " ".join(tokens))
    if membership:
        subject, _, operator, group = membership.groups()
        return [subject, "MEMBERSHIP", group], ("DENIES" if operator.startswith(("excluded", "not")) else "AFFIRMS"), tense
    negatives = [index for index, token in enumerate(tokens) if token in {"not", "never"}]
    if not negatives:
        if any(token in _QUALIFIERS for token in tokens):
            return [], None, "QUALIFIED_ASSERTION_REQUIRES_REVIEW"
        return [token for token in tokens if token not in _AUXILIARIES], "AFFIRMS", tense
    if len(negatives) != 1:
        return [], None, "MULTIPLE_NEGATIONS_REQUIRES_REVIEW"
    negative = negatives[0]
    before, after = tokens[:negative], tokens[negative + 1:]
    if any(token in _QUALIFIERS for token in before + after):
        return [], None, "QUALIFIED_NEGATION_REQUIRES_REVIEW"
    return [
        token for index, token in enumerate(tokens)
        if index != negative and token not in _AUXILIARIES
    ], "DENIES", tense


def _direct_question_contradiction(question: str, sentence: str) -> str:
    question_tokens, question_polarity, question_tense = _proposition(question)
    sentence_tokens, sentence_polarity, sentence_tense = _proposition(sentence)
    if question_polarity not in _POLARITIES:
        return question_tense or "QUESTION_UNSUPPORTED"
    if sentence_polarity not in _POLARITIES:
        return sentence_tense or "CITATION_UNSUPPORTED"
    if sentence_tense != question_tense:
        return "TENSE_MISMATCH_REQUIRES_REVIEW"
    if question_tokens != sentence_tokens:
        return "CITATION_DOES_NOT_DIRECTLY_CONTRADICT_QUESTION"
    if sentence_polarity != question_polarity:
        return "DIRECT_EXPLICIT_EXCLUSION" if "MEMBERSHIP" in question_tokens else "DIRECT_OPPOSITE_POLARITY"
    return "SAME_POLARITY_IS_NOT_CONTRADICTION"


def _source_polarity_conflict(question: str, sentences: list[str]) -> bool:
    question_tokens, question_polarity, question_tense = _proposition(question)
    if question_polarity not in _POLARITIES:
        return False
    polarities = set()
    for sentence in sentences:
        sentence_tokens, sentence_polarity, sentence_tense = _proposition(sentence)
        if sentence_polarity in _POLARITIES and sentence_tense == question_tense and sentence_tokens == question_tokens:
            polarities.add(sentence_polarity)
    return polarities == _POLARITIES


def verify_refutation(
    question: str,
    source_bytes: bytes,
    certificate: dict[str, Any],
    historical_verdict: str,
) -> dict[str, Any]:
    """Verify an historical REFUTED record only when source bytes prove it directly."""
    if not isinstance(question, str) or not isinstance(source_bytes, bytes) or not isinstance(historical_verdict, str):
        return _result("REVIEW_REQUIRED", "API_INPUT_INVALID", historical_verdict if isinstance(historical_verdict, str) else "", [])
    sentences, source_problem = _parse_source(source_bytes)
    if source_problem is not None:
        return _result("REVIEW_REQUIRED", source_problem, historical_verdict, [])
    indexes, certificate_problem = _parse_certificate(source_bytes, sentences, certificate)
    if certificate_problem is not None:
        return _result("REVIEW_REQUIRED", certificate_problem, historical_verdict, indexes)
    hashes = [_sha256(sentences[index].encode("utf-8")) for index in indexes]
    if historical_verdict != "REFUTED":
        return _result("NOT_REVIEWED", "HISTORICAL_VERDICT_NOT_TARGETED", historical_verdict, indexes, hashes)
    if _source_polarity_conflict(question, sentences):
        return _result("REVIEW_REQUIRED", "CONFLICTING_DIRECT_SOURCE_STATEMENTS", historical_verdict, indexes, hashes)
    reasons = [_direct_question_contradiction(question, sentences[index]) for index in indexes]
    if "DIRECT_OPPOSITE_POLARITY" in reasons:
        return _result("REFUTED", "DIRECT_OPPOSITE_POLARITY", historical_verdict, indexes, hashes)
    if "DIRECT_EXPLICIT_EXCLUSION" in reasons:
        return _result("REFUTED", "DIRECT_EXPLICIT_EXCLUSION", historical_verdict, indexes, hashes)
    if any(reason and "REQUIRES_REVIEW" in reason for reason in reasons):
        reason = next(reason for reason in reasons if reason and "REQUIRES_REVIEW" in reason)
        return _result("REVIEW_REQUIRED", reason, historical_verdict, indexes, hashes)
    return _result("INSUFFICIENT", reasons[0] if reasons else "CITATION_LACKS_DIRECT_CLAIM_EVIDENCE", historical_verdict, indexes, hashes)
