"""JSON-safe BM25 ranking traces for the sealed source-return development data."""

from __future__ import annotations

from collections import Counter
import hashlib
import json
from math import log
from typing import Any

from source_return_selection import _CITATION, _tokens, _validate_inputs, select_indices


_CONTRACT = "hswm-source-return-rank-trace/v1"


def _sentence_sha256(sentence: str) -> str:
    return hashlib.sha256(sentence.encode("utf-8")).hexdigest()


def _anchors(summary: str, sentence_count: int, limit: int) -> tuple[list[int], list[dict[str, Any]]]:
    """Match source_return_selection's citation choice and retain all dispositions."""
    selected: list[int] = []
    seen: set[int] = set()
    records: list[dict[str, Any]] = []
    appearance = 1
    for match in _CITATION.finditer(summary):
        for part in match.group(1).split(","):
            index = int(part.strip())
            record: dict[str, Any] = {"appearance": appearance, "index": index}
            appearance += 1
            if index >= sentence_count:
                record["reason"] = "rejected_out_of_range"
            elif index in seen:
                record["reason"] = "rejected_duplicate"
            elif len(selected) >= limit:
                record["reason"] = "rejected_anchor_limit_reached"
            else:
                selected.append(index)
                seen.add(index)
                record.update(reason="selected_anchor", anchor_position=len(selected))
            records.append(record)
    return selected, records


def _rows(question: str, sentences: list[str]) -> tuple[list[str], list[dict[str, Any]]]:
    """Reproduce the BM25 arithmetic in source_return_selection exactly."""
    query_terms = sorted(set(_tokens(question)))
    documents = [Counter(_tokens(sentence)) for sentence in sentences]
    lengths = [document.total() for document in documents]
    count = len(documents)
    average_length = sum(lengths) / count if count else 0.0
    document_frequency = {
        term: sum(term in document for document in documents)
        for term in query_terms
    }
    idf = {
        term: log(1 + (count - frequency + 0.5) / (frequency + 0.5))
        for term, frequency in document_frequency.items()
    }
    rows: list[dict[str, Any]] = []
    for index, document in enumerate(documents):
        normalization = None if average_length == 0.0 else 1.2 * (
            0.25 + 0.75 * lengths[index] / average_length
        )
        contributions = []
        for term in query_terms:
            term_frequency = document[term]
            contribution = (
                0.0
                if normalization is None or term_frequency == 0
                else idf[term] * term_frequency * 2.2 / (term_frequency + normalization)
            )
            contributions.append({
                "term": term,
                "document_frequency": document_frequency[term],
                "idf": idf[term],
                "term_frequency": term_frequency,
                "contribution": contribution,
            })
        rows.append({
            "index": index,
            "sentence_sha256": _sentence_sha256(sentences[index]),
            "token_count": lengths[index],
            "length_normalization": normalization,
            "matched_query_terms": [term for term in query_terms if document[term]],
            "contributions": contributions,
            "score": sum(item["contribution"] for item in contributions),
        })
    ranking = sorted(range(count), key=lambda index: (-rows[index]["score"], index))
    for zero_based_rank, index in enumerate(ranking):
        rows[index]["rank"] = zero_based_rank + 1
    return query_terms, rows


def _arm_reasons(
    rows: list[dict[str, Any]],
    anchor_indexes: list[int],
    limit: int,
) -> None:
    ranked = [row["index"] for row in sorted(rows, key=lambda row: row["rank"])]
    anchor_positions = {index: position + 1 for position, index in enumerate(anchor_indexes)}
    source_only = ranked[:limit]
    summary_return = list(dict.fromkeys([*anchor_indexes, *ranked]))[:limit]
    for row in rows:
        index = row["index"]
        row["anchor_position"] = anchor_positions.get(index)
        if index in anchor_positions:
            summary_reason = "selected_anchor"
        else:
            summary_reason = "rejected_not_selected_anchor"
        if index in source_only:
            source_reason = "selected_rank_within_limit"
        else:
            source_reason = "rejected_rank_exceeds_limit"
        if index in anchor_positions:
            return_reason = "selected_anchor_priority"
        elif index in summary_return:
            return_reason = "selected_bm25_fill"
        elif len(anchor_indexes) >= limit:
            return_reason = "rejected_limit_reached_by_anchor"
        else:
            return_reason = "rejected_rank_exceeds_remaining_capacity"
        row["reason"] = {
            "summary_only": summary_reason,
            "source_only": source_reason,
            "summary_return": return_reason,
        }


def rank_trace(
    question: str,
    summary: str,
    sentences: list[str],
    limit: int = 3,
) -> dict[str, Any]:
    """Return a JSON-safe trace whose selections exactly equal select_indices.

    The trace receives no outcomes, labels, groups, or evaluation results and
    contains no sentence text.  It only explains sentence index selection.
    """
    _validate_inputs(question, summary, sentences, limit)
    anchor_indexes, anchors = _anchors(summary, len(sentences), limit)
    query_terms, rows = _rows(question, sentences)
    _arm_reasons(rows, anchor_indexes, limit)
    selections = select_indices(question, summary, sentences, limit)
    ranked = [row["index"] for row in sorted(rows, key=lambda row: row["rank"])]
    expected = {
        "summary_only": anchor_indexes,
        "source_only": ranked[:limit],
        "summary_return": list(dict.fromkeys([*anchor_indexes, *ranked]))[:limit],
    }
    if selections != expected:
        raise AssertionError("trace selection differs from source_return_selection.select_indices")
    trace = {
        "contract": _CONTRACT,
        "limit": limit,
        "query": {
            "ascii_tokens": query_terms,
            "duplicate_query_tokens_ignored": len(_tokens(question)) - len(query_terms),
        },
        "anchors": anchors,
        "selections": selections,
        "sentences": rows,
        "cross_check": {"selector": "source_return_selection.select_indices", "matches": True},
    }
    json.dumps(trace, ensure_ascii=False, sort_keys=True)
    return trace
