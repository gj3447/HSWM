"""Pure source-return selectors for the exposed 2026-11-15 development cases.

The selectors only choose sentence indexes.  They do not receive outcomes,
groups, labels, or evaluation results, and therefore do not estimate an effect.
"""

from __future__ import annotations

from collections import Counter
from math import log
import re


_CITATION = re.compile(r"\[(\s*\d+\s*(?:,\s*\d+\s*)*)\]")
_TOKEN = re.compile(r"[a-z0-9]+")


def _validate_inputs(question: str, summary: str, sentences: list[str], limit: int) -> None:
    if not isinstance(question, str) or not isinstance(summary, str):
        raise TypeError("question and summary must be strings")
    if not isinstance(sentences, list) or not all(isinstance(sentence, str) for sentence in sentences):
        raise TypeError("sentences must be a list of strings")
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
        raise ValueError("limit must be a non-negative integer")


def _summary_indexes(summary: str, sentence_count: int, limit: int) -> list[int]:
    selected: list[int] = []
    seen: set[int] = set()
    if limit == 0:
        return []
    for match in _CITATION.finditer(summary):
        for part in match.group(1).split(","):
            index = int(part.strip())
            if index >= sentence_count or index in seen:
                continue
            selected.append(index)
            seen.add(index)
            if len(selected) == limit:
                return selected
    return selected


def _tokens(text: str) -> list[str]:
    return _TOKEN.findall(text.lower())


def _bm25_indexes(question: str, sentences: list[str]) -> list[int]:
    if not sentences:
        return []
    terms = sorted(set(_tokens(question)))
    documents = [Counter(_tokens(sentence)) for sentence in sentences]
    lengths = [doc.total() for doc in documents]
    count = len(documents)
    average_length = sum(lengths) / count
    if not average_length:
        return list(range(count))

    idf = {}
    for term in terms:
        frequency = sum(term in doc for doc in documents)
        idf[term] = log(1 + (count - frequency + 0.5) / (frequency + 0.5))

    scores = []
    for index, doc in enumerate(documents):
        normalization = 1.2 * (0.25 + 0.75 * lengths[index] / average_length)
        score = sum(idf[t] * doc[t] * 2.2 / (doc[t] + normalization) for t in terms)
        scores.append((score, index))

    scores.sort(key=lambda row: (-row[0], row[1]))
    return [index for _score, index in scores]


def select_indices(question: str, summary: str, sentences: list[str], limit: int = 3) -> dict[str, list[int]]:
    """Return citation-only, source-only, and citation-then-source sentence indexes."""
    _validate_inputs(question, summary, sentences, limit)
    summary_only = _summary_indexes(summary, len(sentences), limit)
    ranked = _bm25_indexes(question, sentences)
    source_only = ranked[:limit]
    summary_return = list(dict.fromkeys([*summary_only, *ranked]))[:limit]
    return {
        "summary_only": summary_only,
        "summary_return": summary_return,
        "source_only": source_only,
    }
