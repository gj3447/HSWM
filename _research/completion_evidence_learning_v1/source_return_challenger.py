"""Deterministic source-return candidate for a bounded, exposed development use.

``hswm-source-return-challenger/v1`` consumes only a question, a textual
summary, and source sentences.  It deliberately accepts neither source IDs,
gold labels, rationale indexes, historical outcomes, nor a model response.

The summary grammar is intentionally narrow.  Only the first ``OBS:`` segment
ending before ``; CLAIM:`` or ``; GAP:`` can contribute to selection.  The
returned trace contains indexes, question tokens, and numeric scores.  It
never returns sentence text or the input summary.
"""

from __future__ import annotations

from collections import Counter
from math import log
import re
from typing import Any


REGISTRATION = "hswm-source-return-challenger/v1"
_TOKEN = re.compile(r"[a-z0-9]+")
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_OBS = re.compile(r"^\s*OBS\s*:\s*(.*?)(?=\b(?:CLAIM|GAP|OBS)\s*:|$)", re.I | re.S)
_NEGATIONS = frozenset({
    "no", "not", "never", "without", "none", "neither", "nor", "lack",
    "lacks", "lacking", "absent", "absence", "unable", "cannot", "cant",
    "didnt", "doesnt", "isnt", "wasnt", "arent", "werent", "non",
})
_K1 = 1.2
_B = 0.75
_BM25_WEIGHT = 0.55
_COVERAGE_WEIGHT = 0.25
_OBS_WEIGHT = 0.15
_MARKER_WEIGHT = 0.05
_DIVERSITY_PENALTY = 0.20


def _validate(question: str, summary: str, sentences: list[str], limit: int) -> None:
    if not isinstance(question, str) or not isinstance(summary, str):
        raise TypeError("question and summary must be strings")
    if not isinstance(sentences, list) or not all(isinstance(sentence, str) for sentence in sentences):
        raise TypeError("sentences must be a list of strings")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
        raise ValueError("limit must be a non-negative integer")


def _tokens(text: str) -> list[str]:
    return _TOKEN.findall(text.lower())


def _unique(tokens: list[str]) -> list[str]:
    return list(dict.fromkeys(tokens))


def _obs_tokens(summary: str) -> list[str]:
    """Extract only the permitted evidence-bearing OBS text.

    Malformed summaries and summaries without ``OBS:`` provide an empty support
    signal.  CLAIM and GAP text is not tokenized.
    """
    match = _OBS.match(summary)
    return _unique(_tokens(match.group(1))) if match else []


def _bm25_raw(query_terms: list[str], documents: list[Counter[str]]) -> list[float]:
    if not documents:
        return []
    lengths = [document.total() for document in documents]
    average_length = sum(lengths) / len(lengths)
    if average_length == 0:
        return [0.0] * len(documents)
    idf = {
        term: log(1 + (len(documents) - sum(term in document for document in documents) + 0.5)
                  / (sum(term in document for document in documents) + 0.5))
        for term in query_terms
    }
    scores: list[float] = []
    for length, document in zip(lengths, documents, strict=True):
        denominator_scale = _K1 * (1 - _B + _B * length / average_length)
        scores.append(sum(
            idf[term] * document[term] * (_K1 + 1) / (document[term] + denominator_scale)
            for term in query_terms
        ))
    return scores


def _normalise(scores: list[float]) -> list[float]:
    maximum = max(scores, default=0.0)
    return [score / maximum if maximum > 0 else 0.0 for score in scores]


def _marker_match(question: str, sentence: str) -> float:
    question_numbers = set(_NUMBER.findall(question.lower()))
    sentence_numbers = set(_NUMBER.findall(sentence.lower()))
    question_terms = set(_tokens(question))
    sentence_terms = set(_tokens(sentence))
    numeric_match = bool(question_numbers & sentence_numbers)
    negation_match = bool(question_terms & _NEGATIONS) and bool(sentence_terms & _NEGATIONS)
    return 1.0 if numeric_match or negation_match else 0.0


def _jaccard(left: set[str], right: set[str]) -> float:
    union = left | right
    return len(left & right) / len(union) if union else 0.0


def _score_candidates(question: str, summary: str, sentences: list[str]) -> tuple[list[str], list[str], list[dict[str, Any]]]:
    query_terms = _unique(_tokens(question))
    observation_terms = _obs_tokens(summary)
    observation_set = set(observation_terms)
    documents = [Counter(_tokens(sentence)) for sentence in sentences]
    raw_bm25 = _bm25_raw(query_terms, documents)
    normalized_bm25 = _normalise(raw_bm25)
    candidates: list[dict[str, Any]] = []
    for index, (sentence, document) in enumerate(zip(sentences, documents, strict=True)):
        terms = set(document)
        query_contribution = [term for term in query_terms if term in terms]
        coverage = len(query_contribution) / len(query_terms) if query_terms else 0.0
        observation_support = len(terms & observation_set) / len(terms) if terms and observation_set else 0.0
        marker = _marker_match(question, sentence)
        candidates.append({
            "sentence_index": index,
            "sentence_terms": terms,
            "query_contribution_tokens": query_contribution,
            "scores": {
                "bm25_raw": raw_bm25[index],
                "bm25_normalized": normalized_bm25[index],
                "query_coverage": coverage,
                "obs_support": observation_support,
                "numeric_or_negation_match": marker,
            },
        })
    return query_terms, observation_terms, candidates


def select_challenger(question: str, summary: str, sentences: list[str], limit: int = 3) -> dict[str, Any]:
    """Choose up to ``limit`` source indexes with a fixed diversity-aware score.

    At each step the selector chooses the unselected sentence maximizing

    ``0.55*bm25_norm + 0.25*coverage + 0.15*obs_support + 0.05*marker
       - 0.20*max_jaccard_with_selected``.

    A lower sentence index resolves exact ties.  ``summary == ""`` provides a
    source-only run with zero observation support.
    """
    _validate(question, summary, sentences, limit)
    query_terms, observation_terms, candidates = _score_candidates(question, summary, sentences)
    chosen: list[dict[str, Any]] = []
    selected_terms: list[set[str]] = []
    remaining = {candidate["sentence_index"] for candidate in candidates}
    trace: list[dict[str, Any]] = []

    for step in range(min(limit, len(candidates))):
        scored: list[dict[str, Any]] = []
        for candidate in candidates:
            index = candidate["sentence_index"]
            if index not in remaining:
                continue
            overlap = max((_jaccard(candidate["sentence_terms"], prior) for prior in selected_terms), default=0.0)
            parts = candidate["scores"]
            base = (
                _BM25_WEIGHT * parts["bm25_normalized"]
                + _COVERAGE_WEIGHT * parts["query_coverage"]
                + _OBS_WEIGHT * parts["obs_support"]
                + _MARKER_WEIGHT * parts["numeric_or_negation_match"]
            )
            scored.append({
                "sentence_index": index,
                "query_contribution_tokens": candidate["query_contribution_tokens"],
                "scores": {
                    **parts,
                    "base": base,
                    "max_selected_jaccard": overlap,
                    "diversity_penalty": _DIVERSITY_PENALTY * overlap,
                    "final": base - _DIVERSITY_PENALTY * overlap,
                },
            })
        scored.sort(key=lambda item: (-item["scores"]["final"], item["sentence_index"]))
        winner = scored[0]
        trace.append({"step": step + 1, "candidates": scored, "selected_sentence_index": winner["sentence_index"]})
        chosen.append(winner)
        selected_terms.append(candidates[winner["sentence_index"]]["sentence_terms"])
        remaining.remove(winner["sentence_index"])

    sanitized_selected = [
        {"sentence_index": item["sentence_index"], "step": position + 1,
         "query_contribution_tokens": item["query_contribution_tokens"], "scores": item["scores"]}
        for position, item in enumerate(chosen)
    ]
    return {
        "registration": REGISTRATION,
        "input": {
            "sentence_count": len(sentences),
            "limit": limit,
            "question_token_count": len(query_terms),
            "obs_token_count": len(observation_terms),
            "distinct_obs_token_chars": len(" ".join(observation_terms)),
        },
        "selected": sanitized_selected,
        "trace": trace,
    }
