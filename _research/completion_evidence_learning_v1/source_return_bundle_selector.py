"""Select a bounded source bundle from a typed historical certificate.

The function receives source identity and sentence indexes only.  It has no
access to sentence text, labels, rationale sets, scores, outcomes, or results.
"""

from __future__ import annotations

import re
import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

from source_return_selection import select_indices


_SHA256 = re.compile(r"^[0-9a-f]{64}$")


def _valid_index(value: object, sentence_count: int) -> bool:
    return type(value) is int and 0 <= value < sentence_count


def _validate_frozen_inputs(
    source_sha: str,
    sentence_count: int,
    lexical: list[int],
    strict_anchors: list[int],
) -> None:
    if not isinstance(source_sha, str) or not _SHA256.fullmatch(source_sha):
        raise ValueError("source_sha must be a lowercase SHA-256 digest")
    if type(sentence_count) is not int or sentence_count < 0:
        raise ValueError("sentence_count must be a non-negative integer")
    if not isinstance(lexical, list) or len(lexical) != min(3, sentence_count):
        raise ValueError("lexical must contain exactly min(3, sentence_count) indexes")
    if not all(_valid_index(index, sentence_count) for index in lexical) or len(set(lexical)) != len(lexical):
        raise ValueError("lexical indexes must be unique in-range integers")
    if not isinstance(strict_anchors, list):
        raise TypeError("strict_anchors must be a list")
    if not all(
        _valid_index(index, sentence_count) for index in strict_anchors
    ) or len(set(strict_anchors)) != len(strict_anchors):
        raise ValueError("strict_anchors must be unique in-range integers")


def _pool(sentence_count: int, lexical: list[int], strict_anchors: list[int]) -> list[int]:
    indexes = set(lexical)
    for anchor in (*lexical, *strict_anchors):
        indexes.update(index for index in (anchor - 1, anchor, anchor + 1) if 0 <= index < sentence_count)
    return sorted(indexes)


def _fallback(lexical: list[int], pool: list[int], reason: str) -> dict[str, Any]:
    return {
        "selected": list(lexical),
        "pool": pool,
        "reason": reason,
        "accepted": False,
        "certificate_indices": [],
        "support_status": "UNCONFIRMED_SEARCH_CANDIDATE",
    }


def _certificate_problem(
    source_sha: str,
    sentence_count: int,
    pool: list[int],
    certificate: dict[str, Any] | None,
) -> tuple[str | None, list[int]]:
    if certificate is None:
        return "CERTIFICATE_ABSENT", []
    if not isinstance(certificate, dict):
        return "CERTIFICATE_NOT_OBJECT", []
    if set(certificate) != {"sourceSha256", "indices"}:
        return "CERTIFICATE_KEYS_INVALID", []
    if certificate["sourceSha256"] != source_sha:
        return "CERTIFICATE_SOURCE_SHA_MISMATCH", []
    indexes = certificate["indices"]
    if not isinstance(indexes, list):
        return "CERTIFICATE_INDICES_NOT_LIST", []
    if not indexes:
        return "CERTIFICATE_INDICES_EMPTY", []
    if len(indexes) > 3:
        return "CERTIFICATE_INDICES_OVER_LIMIT", []
    if not all(_valid_index(index, sentence_count) for index in indexes):
        return "CERTIFICATE_INDEX_OUT_OF_RANGE", []
    if len(set(indexes)) != len(indexes):
        return "CERTIFICATE_INDICES_DUPLICATE", []
    if any(index not in pool for index in indexes):
        return "CERTIFICATE_OUTSIDE_CANDIDATE_POOL", []
    return None, list(indexes)


def choose_bundle(
    source_sha: str,
    sentence_count: int,
    lexical: list[int],
    strict_anchors: list[int],
    certificate: dict[str, Any] | None,
) -> dict[str, Any]:
    """Return a <=3 index bundle and an auditable certificate disposition."""
    _validate_frozen_inputs(source_sha, sentence_count, lexical, strict_anchors)
    pool = _pool(sentence_count, lexical, strict_anchors)
    problem, certificate_indexes = _certificate_problem(source_sha, sentence_count, pool, certificate)
    if problem is not None:
        return _fallback(lexical, pool, problem)
    selected = list(certificate_indexes)
    for index in lexical:
        if len(selected) == 3:
            break
        if index not in selected:
            selected.append(index)
    return {
        "selected": selected,
        "pool": pool,
        "reason": "CERTIFICATE_ACCEPTED",
        "accepted": True,
        "certificate_indices": certificate_indexes,
        "support_status": "HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED",
    }


def select_from_document(source: bytes, question: str, anchors: dict | None, certificate: dict | None) -> dict:
    """Use the exact UTF-8 bytes of a numbered evidence document as its revision."""
    document = json.loads(source.decode("utf-8"))
    parts = document["sentences"]
    if not isinstance(parts, list) or not all(isinstance(p, dict) and type(p.get("index")) is int
                                              and p["index"] == i and isinstance(p.get("text"), str)
                                              for i, p in enumerate(parts)):
        raise ValueError("Expected an ordered zero-based evidence document")
    source_sha = hashlib.sha256(source).hexdigest()
    lexical = select_indices(question, "", [p["text"] for p in parts])["source_only"]
    strict = []
    problem = None
    if anchors is not None:
        if not isinstance(anchors, dict) or set(anchors) != {"sourceSha256", "indices"}:
            problem = "ANCHOR_PACKET_INVALID"
        elif anchors["sourceSha256"] != source_sha:
            problem = "ANCHOR_SOURCE_SHA_MISMATCH"
        elif not isinstance(anchors["indices"], list) or not all(
            _valid_index(i, len(parts)) for i in anchors["indices"]
        ) or len(set(anchors["indices"])) != len(anchors["indices"]):
            problem = "ANCHOR_INDICES_INVALID"
        else:
            strict = anchors["indices"]
    result = choose_bundle(source_sha, len(parts), lexical, strict, None if problem else certificate)
    if problem:
        result["reason"] = problem
    # Keep a rejected, same-document bundle inspectable without placing it in the selection.
    review_indices = []
    if isinstance(certificate, dict) and certificate.get("sourceSha256") == source_sha:
        supplied = certificate.get("indices")
        if isinstance(supplied, list) and all(_valid_index(i, len(parts)) for i in supplied):
            review_indices = list(supplied)
    return {**result, "lexical": lexical, "sourceSha256": source_sha, "suppliedDocumentIndices": review_indices}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=select_from_document.__doc__)
    parser.add_argument("--source", required=True, type=Path, help="Exact numbered evidence JSON bytes")
    parser.add_argument("--question", required=True, help="Query text")
    parser.add_argument("--anchors", type=Path, help="Optional sourceSha256/indices JSON packet")
    parser.add_argument("--certificate", type=Path, help="Optional sourceSha256/indices JSON packet")
    args = parser.parse_args()
    try:
        result = select_from_document(
            args.source.read_bytes(), args.question,
            json.loads(args.anchors.read_text()) if args.anchors else None,
            json.loads(args.certificate.read_text()) if args.certificate else None,
        )
    except (OSError, TypeError, ValueError, KeyError) as error:
        parser.exit(2, f"Invalid evidence input: {error}\n")
    print(json.dumps(result, sort_keys=True, indent=2))
