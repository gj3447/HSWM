"""Resolve a single death-alone endpoint from source text without changing HSWM judgment."""

from __future__ import annotations

import re
from typing import Any

REGISTRATION = "hswm-source-endpoint-search/v1"
_COMPARISON = re.compile(
    r"(?P<left>[^.;:]{2,80}?)\s+compared\s+with\s+(?P<right>[^.;:]{2,80}?)(?:[.,;]|$)", re.IGNORECASE
)
_HR = re.compile(
    r"\badjusted\s+hazard(?:s)?\s+ratios?\s+(?:for other endpoints\s+)?(?:was|were|of)\s+"
    r"(?P<hr>\d+(?:\.\d+)?)\s*\(\s*(?P<low>\d+(?:\.\d+)?)\s*to\s*(?P<high>\d+(?:\.\d+)?)\s*\)"
    r"\s*for\s+(?P<endpoint>[^.;,]+)",
    re.IGNORECASE,
)


def _need(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def _death_alone(endpoint: str) -> bool:
    cleaned = endpoint.lower().strip()
    return cleaned in {"death", "death alone", "progression to death"}


def _compound(endpoint: str) -> bool:
    return "death" in endpoint.lower() and (" or " in endpoint.lower() or " and " in endpoint.lower())


def _question_is_death_rate(question: str) -> bool:
    words = set(re.findall(r"[a-z]+", question.lower()))
    return "death" in words and "same" in words and bool(words & {"rate", "ratio", "risk"})


def _question_is_composite_or_causal(question: str) -> bool:
    words = set(re.findall(r"[a-z]+", question.lower()))
    return (
        bool(re.search(r"\b(?:or\s+death|death\s+or)\b", question, re.IGNORECASE))
        or "composite" in words
        or bool(words & {"cause", "causes", "causal", "effect", "affect"})
    )


def _groups_match_question(question: str, groups: dict[str, str]) -> bool:
    norm = lambda s: [w.rstrip("s") for w in re.findall(r"[a-z]+", s.lower()) if w not in {"a", "an", "the"}]
    target = re.search(
        r"\b(?:patients|people|participants|subjects) (?:in|with) (.+?) (?:progress|have|had|die|face)\b",
        question,
        re.IGNORECASE,
    )
    if not target:
        target = re.match(r"(.+?) and (?:no|without)\b", question, re.IGNORECASE)
    observed = re.sub(
        r"^(?:(?:participants|patients|people|subjects) (?:in|with) )",
        "",
        groups["left"],
        flags=re.IGNORECASE,
    )
    if not target or norm(target[1]) != norm(observed):
        return False
    comparison = re.search(
        r"\b(?:without|no|not in)\s+(.+?)(?:\s+(?:have|had) the same|[.?!]?$)", question, re.IGNORECASE
    )
    observed_terms = norm(observed)
    if not comparison or norm(comparison[1]) not in (observed_terms, observed_terms[-1:]):
        return False
    right = re.fullmatch(
        r"(?:(?:those|participants|patients|people|subjects) )?(?:without|no)(?: (.+))?",
        groups["right"],
        re.IGNORECASE,
    )
    return right is not None and (not right[1] or norm(right[1]) == norm(observed))


def _comparison_context(
    sentences: list[str], before: int, cited: set[int]
) -> tuple[int, dict[str, str]] | None:
    for index in (before, before - 1):
        if index < 0 or index not in cited:
            continue
        if index != before and not re.match(
            r"^\s*Adjusted hazards? ratios? for other endpoints\b", sentences[before], re.IGNORECASE
        ):
            continue
        match = _COMPARISON.search(sentences[index])
        if match and "adjusted hazard" in sentences[index].lower():
            left = re.split(r"\bfor\s+", match["left"], flags=re.IGNORECASE)[-1].strip()
            return index, {"left": left, "right": match["right"].strip()}
    return None


def resolve_endpoint(question: str, sentences: list[str], cited: list[int]) -> dict[str, Any]:
    """Return a source-bound death-alone HR observation or a hold result.

    The resolver recognizes an observational comparison only.  It does not
    decide the parent claim, infer causality, or read a label/gold answer.
    """
    if not isinstance(question, str):
        raise TypeError("question must be a string")
    if not isinstance(sentences, list) or not all(isinstance(sentence, str) for sentence in sentences):
        raise TypeError("sentences must be a list of strings")
    if not isinstance(cited, list) or not all(type(index) is int for index in cited):
        raise TypeError("cited must be a list of integer sentence indexes")
    _need(
        len(cited) == len(set(cited)) and all(0 <= index < len(sentences) for index in cited),
        "Invalid cited indexes",
    )
    if not _question_is_death_rate(question):
        return {
            "status": "HOLD_QUESTION_NOT_DEATH_RATE",
            "measurement_index": None,
            "reason": "QUESTION_SCOPE",
        }
    if _question_is_composite_or_causal(question):
        return {
            "status": "HOLD_QUESTION_COMPOSITE_OR_CAUSAL",
            "measurement_index": None,
            "reason": "QUESTION_SCOPE",
        }

    cited_set = set(cited)
    compound_seen = False
    null_seen = False
    context_missing_seen = False
    death_estimates = 0
    candidates = []
    for index, sentence in enumerate(sentences):
        for match in _HR.finditer(sentence):
            endpoint = " ".join(match["endpoint"].lower().split())
            if _compound(endpoint):
                compound_seen = True
                continue
            if not _death_alone(endpoint):
                continue
            death_estimates += 1
            context = _comparison_context(sentences, index, cited_set)
            if context is None:
                context_missing_seen = True
                continue
            ratio, low, high = (float(match[name]) for name in ("hr", "low", "high"))
            if not (0 < low <= ratio <= high):
                continue
            contains_null = low <= 1.0 <= high
            if contains_null:
                null_seen = True
                continue
            context_index, groups = context
            if not _groups_match_question(question, groups):
                continue
            candidates.append(
                {
                    "status": "FOUND_OBSERVATIONAL_DEATH_ALONE",
                    "measurement_index": index,
                    "comparison_context_index": context_index,
                    "endpoint": endpoint,
                    "hazard_ratio": ratio,
                    "confidence_interval": {"lower": low, "upper": high, "contains_null": False},
                    "groups": groups,
                    "scope": {
                        "endpoint_scope": "DEATH_ALONE_NOT_COMPOSITE",
                        "comparison_scope": "SOURCE_REPORTED_ADJUSTED_ASSOCIATION",
                        "causal_status": "NOT_ESTABLISHED",
                        "provenance_indexes": sorted({context_index, index}),
                    },
                    "reason": None,
                }
            )
    if death_estimates > 1:
        return {
            "status": "HOLD_MULTIPLE_DEATH_ALONE_MEASURES",
            "measurement_index": None,
            "reason": "MULTIPLE_DEATH_ALONE_HR_RESULTS",
        }
    if len(candidates) == 1:
        return candidates[0]
    if compound_seen and not death_estimates:
        return {
            "status": "HOLD_COMPOUND_ENDPOINT_ONLY",
            "measurement_index": None,
            "reason": "DEATH_ALONE_MEASURE_NOT_FOUND",
        }
    if null_seen:
        return {
            "status": "HOLD_CI_INCLUDES_NULL",
            "measurement_index": None,
            "reason": "SAME_RATE_NOT_EXCLUDED",
        }
    if context_missing_seen:
        return {
            "status": "HOLD_COMPARISON_CONTEXT_MISSING",
            "measurement_index": None,
            "reason": "NO_EXPLICIT_GROUP_CONTEXT",
        }
    possible = any(
        "death" in sentence.lower() and "adjusted hazard" in sentence.lower() for sentence in sentences
    )
    return {
        "status": "HOLD_DEATH_ALONE_MEASURE_MISSING",
        "measurement_index": None,
        "reason": "NO_ELIGIBLE_ADJUSTED_HR" if possible else "NO_DEATH_ALONE_HR_WITH_CI",
    }
