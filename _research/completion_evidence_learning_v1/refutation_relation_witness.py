"""Strict synthetic relation witnesses without corpus, labels, or model scores.

The accepted language is a deliberately small role-marked surface grammar.
Anything outside it is REVIEW, keeping this helper unsuitable for free-form
scientific interpretation until an independently evaluated parser exists.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any


_VALUE = r"(?P<{name}>[a-z][a-z0-9-]*)"
_TAIL = (
    r" for population " + _VALUE.format(name="population")
    + r" at time " + _VALUE.format(name="time")
    + r" under condition " + _VALUE.format(name="condition") + r"\."
)
_ACTIVE = re.compile(
    r"^participant " + _VALUE.format(name="participant")
    + r" (?P<relation>increased|decreased) object " + _VALUE.format(name="object")
    + _TAIL + r"$"
)
_PASSIVE = re.compile(
    r"^object " + _VALUE.format(name="object")
    + r" was (?P<relation>increased|decreased) by participant " + _VALUE.format(name="participant")
    + _TAIL + r"$"
)
_COMPARATIVE = re.compile(
    r"^participant " + _VALUE.format(name="participant")
    + r" had (?P<relation>higher|lower) object " + _VALUE.format(name="object")
    + r" than baseline " + _VALUE.format(name="baseline") + _TAIL + r"$"
)
_NO_CHANGE_ACTIVE = re.compile(
    r"^participant " + _VALUE.format(name="participant")
    + r" had no change in object " + _VALUE.format(name="object") + _TAIL + r"$"
)
_NO_CHANGE_PASSIVE = re.compile(
    r"^no change in object " + _VALUE.format(name="object")
    + r" was observed for participant " + _VALUE.format(name="participant") + _TAIL + r"$"
)
_ANTECEDENT = re.compile(
    r"^this measurement was (?P<relation>increased|decreased) by participant "
    + _VALUE.format(name="participant") + _TAIL + r"$"
)
_DIRECTION = {"increased": "POSITIVE", "higher": "POSITIVE", "decreased": "NEGATIVE", "lower": "NEGATIVE"}
_OPPOSES = {
    "impedes": "NEGATIVE", "hinders": "NEGATIVE", "blocks": "NEGATIVE", "lower": "NEGATIVE",
    "promote": "POSITIVE", "promotes": "POSITIVE", "facilitate": "POSITIVE",
    "facilitates": "POSITIVE", "enable": "POSITIVE", "enables": "POSITIVE", "higher": "POSITIVE",
}
_SUBCLAUSE_UNSAFE = {"not", "never", "may", "might", "could", "would", "if", "unless"}
_NP = r"[a-z][a-z0-9-]*(?: [a-z0-9][a-z0-9-]*){0,4}"
_NATURAL_SCOPE = rf" among (?P<population>{_NP}) during (?P<time>{_NP}) under (?P<condition>{_NP})\."
_NATURAL_ACTIVE = re.compile(rf"(?P<participant>{_NP}) (?P<verb>increased|raised|reduced|decreased|lowered) (?P<object>{_NP})" + _NATURAL_SCOPE)
_NATURAL_PASSIVE = re.compile(rf"(?P<object>{_NP}) was (?P<verb>increased|raised|reduced|decreased|lowered) by (?P<participant>{_NP})" + _NATURAL_SCOPE)
_UNBOUND = {"not", "no", "may", "might", "would", "possibly", "expected", "allegedly", "unless", "if",
            "statistically", "significant", "associated", "correlated", "some", "only", "most", "all", "or", "and"}


def _role_hashes(statement: dict[str, str]) -> dict[str, str]:
    return {
        role: hashlib.sha256(value.encode("utf-8")).hexdigest()
        for role, value in sorted(statement.items())
        if role not in {"surface", "direction"}
    }


def _parse(text: str) -> dict[str, str] | None:
    normalized = text.strip().lower()
    for form, pattern in (("PASSIVE", _NATURAL_PASSIVE), ("ACTIVE", _NATURAL_ACTIVE)):
        match = pattern.fullmatch(normalized)
        if match and not set(normalized.rstrip(".").split()) & _UNBOUND:
            roles = match.groupdict()
            verb = roles.pop("verb")
            return {**roles, "surface": form,
                    "direction": "POSITIVE" if verb in {"increased", "raised"} else "NEGATIVE"}
    for surface, pattern in (
        ("ACTIVE", _ACTIVE),
        ("PASSIVE", _PASSIVE),
        ("COMPARATIVE", _COMPARATIVE),
        ("NO_CHANGE_ACTIVE", _NO_CHANGE_ACTIVE),
        ("NO_CHANGE_PASSIVE", _NO_CHANGE_PASSIVE),
    ):
        match = pattern.fullmatch(normalized)
        if not match:
            continue
        values = match.groupdict()
        relation = values.pop("relation", "no-change")
        return {
            **values,
            "surface": surface,
            "direction": "NONE" if surface.startswith("NO_CHANGE") else _DIRECTION[relation],
        }
    return None


def _same_roles(left: dict[str, str], right: dict[str, str]) -> bool:
    roles = {"participant", "object", "population", "time", "condition"}
    return all(left.get(role) == right.get(role) for role in roles) and left.get("baseline") == right.get("baseline")


def _family(question: dict[str, str], evidence: dict[str, str]) -> str:
    if "NONE" in {question["direction"], evidence["direction"]}:
        return "NO_CHANGE_CONTRAST"
    if evidence["surface"] == "EXPLICIT_ANTECEDENT_PAIR":
        return "EXPLICIT_ANTECEDENT_PAIR"
    return "OPPOSED_DIRECTION"


def _source_conflict(sentences: list[str], statement: dict[str, str]) -> bool:
    directions = set()
    for sentence in sentences:
        candidate = _parse(sentence)
        if candidate and _same_roles(candidate, statement):
            directions.add(candidate["direction"])
    return len(directions) > 1


def _opposed_subclause(text: str) -> dict[str, str] | None:
    """Recognize a weak, posthoc surface-direction candidate only."""
    tokens = re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)*", text.lower())
    if any(mark in text for mark in ('"', "“", "”", ";")):
        return None
    if tokens[:1] == ["the"]:
        tokens = tokens[1:]
    if len(tokens) < 3 or any(token in _SUBCLAUSE_UNSAFE for token in tokens):
        return None
    participant = tokens[0]
    verb_index = next((index for index, token in enumerate(tokens) if token in _OPPOSES), None)
    if verb_index is None or verb_index < 1:
        return None
    # Only allow a direct predicate or a coordinated purpose clause with the same subject.
    if verb_index > 1:
        prefix = " ".join(tokens[1:verb_index])
        if not re.search(r"\band interacts with (?:the )?[a-z0-9-]+ to$", prefix):
            return None
    tail = tokens[verb_index + 1:]
    stop = next((index for index, token in enumerate(tail) if token in {"resulting", "for", "at", "under"}), len(tail))
    object_tokens = tail[:stop]
    if not object_tokens:
        return None
    return {
        "participant": participant,
        "object": "-".join(object_tokens),
        "direction": _OPPOSES[tokens[verb_index]],
    }


def _antecedent(
    cited: list[int],
    sentences: list[str],
    question: dict[str, str],
) -> tuple[dict[str, str] | None, str | None]:
    if len(cited) != 2:
        return None, "ANTECEDENT_PAIR_REQUIRES_EXACTLY_TWO_CITATIONS"
    first, second = cited
    match = _ANTECEDENT.fullmatch(sentences[second].strip().lower())
    if not match:
        return None, "UNSUPPORTED_SURFACE"
    antecedents = []
    for index in range(second):
        parsed = _parse(sentences[index])
        if parsed:
            antecedents.append(parsed)
    if len(antecedents) != 1 or second != first + 1 or _parse(sentences[first]) is None:
        return None, "ANTECEDENT_NOT_UNIQUE"
    antecedent = antecedents[0]
    values = {
        **antecedent,
        "participant": match.group("participant"),
        "population": match.group("population"),
        "time": match.group("time"),
        "condition": match.group("condition"),
        "surface": "EXPLICIT_ANTECEDENT_PAIR",
        "direction": _DIRECTION[match.group("relation")],
    }
    if (not _same_roles(values, antecedent) or values["direction"] != antecedent["direction"]):
        return None, "ANTECEDENT_SCOPE_OR_DIRECTION_CHANGED"
    if not _same_roles(values, question):
        return None, "ROLE_OR_SCOPE_MISMATCH"
    return values, None


def relation_witness(question: str, sentences: list[str], cited: list[int]) -> dict[str, Any]:
    """Verify a small supported relation transformation without returning text."""
    if not isinstance(question, str) or not isinstance(sentences, list) or not all(isinstance(item, str) for item in sentences):
        return {"status": "REVIEW", "reason": "API_INPUT_INVALID", "indices": [], "family": None, "matched_roles": {}}
    if not isinstance(cited, list) or not cited or len(cited) > 3 or cited != sorted(cited):
        return {"status": "REVIEW", "reason": "CITATION_ORDER_OR_SIZE_INVALID", "indices": list(cited) if isinstance(cited, list) else [], "family": None, "matched_roles": {}}
    if len(set(cited)) != len(cited) or not all(type(index) is int and 0 <= index < len(sentences) for index in cited):
        return {"status": "REVIEW", "reason": "CITATION_INDEX_INVALID", "indices": cited, "family": None, "matched_roles": {}}
    opposed_question = _opposed_subclause(question)
    opposed_evidence = _opposed_subclause(sentences[cited[-1]])
    if (
        opposed_question and opposed_evidence
        and opposed_question["participant"] == opposed_evidence["participant"]
        and opposed_question["object"] == opposed_evidence["object"]
        and opposed_question["direction"] != opposed_evidence["direction"]
    ):
        return {
            "status": "REVIEW",
            "reason": "OPPOSED_SUBCLAUSE_REQUIRES_FULL_CLAUSE_REVIEW",
            "indices": cited,
            "family": "OPPOSED_SUBCLAUSE",
            "matched_roles": _role_hashes(opposed_question),
        }
    question_statement = _parse(question)
    if question_statement is None:
        return {"status": "REVIEW", "reason": "QUESTION_SURFACE_UNSUPPORTED", "indices": cited, "family": None, "matched_roles": {}}
    if _source_conflict(sentences, question_statement):
        return {"status": "REVIEW", "reason": "SOURCE_INTERNAL_DIRECTION_CONFLICT", "indices": cited, "family": None, "matched_roles": {}}
    if any('"' in sentence or "'" in sentence for sentence in sentences):
        return {"status": "REVIEW", "reason": "QUOTED_SOURCE_REQUIRES_REVIEW", "indices": cited, "family": None, "matched_roles": {}}
    if len(cited) == 2 and sentences[cited[1]].strip().lower().startswith("this measurement"):
        evidence, reason = _antecedent(cited, sentences, question_statement)
        if reason:
            return {"status": "REVIEW", "reason": reason, "indices": cited, "family": None, "matched_roles": {}}
    else:
        if len(cited) != 1:
            return {"status": "REVIEW", "reason": "MULTI_SENTENCE_CONJUNCTION_REQUIRES_REVIEW", "indices": cited, "family": None, "matched_roles": {}}
        evidence = _parse(sentences[cited[0]])
        if evidence is None:
            return {"status": "REVIEW", "reason": "EVIDENCE_SURFACE_UNSUPPORTED", "indices": cited, "family": None, "matched_roles": {}}
    if not _same_roles(question_statement, evidence):
        return {"status": "REVIEW", "reason": "ROLE_OR_SCOPE_MISMATCH", "indices": cited, "family": None, "matched_roles": {}}
    if question_statement["direction"] == evidence["direction"]:
        return {
            "status": "REVIEW",
            "reason": "SAME_DIRECTION_SUPPORT_NOT_REFUTATION",
            "indices": cited,
            "family": None,
            "matched_roles": _role_hashes(question_statement),
        }
    return {
        "status": "VERIFIED",
        "reason": "STRICT_ROLE_DIRECTION_OPPOSITION",
        "indices": cited,
        "family": _family(question_statement, evidence),
        "matched_roles": _role_hashes(question_statement),
    }
