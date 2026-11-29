"""Apply comparison retrieval and a conservative, source-bound refutation check."""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

from comparison_evidence_repair import retrieve_comparison_evidence
from refutation_evidence_repair import verify_refutation
from source_return_bundle_replay import strict_observation_indices
from source_return_bundle_selector import select_from_document


LABELS = {"SUPPORTED", "REFUTED", "INSUFFICIENT"}


def gap_terms(question: str, summary: str, sentences: list[str]) -> list[str]:
    """Find an explicitly reported missing term. Absence of a literal is only a lexical signal."""
    gap = re.search(r";\s*GAP\s*:\s*(.+)$", summary, re.I)
    if not gap:
        return []
    clause = re.match(r"\s*([a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,3})\s+(?:is\s+|was\s+)?not\s+(?:mentioned|reported|stated|described)\b",
                      gap[1], re.I)
    if not clause:
        return []
    def words(text):
        return set(re.findall(r"[a-z][a-z-]*", text.lower()))
    terms = words(clause[1]) & words(question)
    return sorted(terms - words(" ".join(sentences)) - {"the", "was", "is", "are", "and", "this", "that"})


def observation_text(summary):
    match = re.match(r"^\s*OBS\s*:\s*(.*?)(?=\b(?:OBS|CLAIM|GAP)\s*:|$)", summary, re.I | re.S)
    return match[1].strip(" ;\n") if match else ""


def repair_decision(source: bytes, question: str, history: dict) -> dict:
    """Return retrieval candidates and an audit disposition as separate outputs.

    history carries analysis, verdict, indices, and exact source/question digests.
    The replay authenticates that packet against the native traces before calling here.
    """
    source_sha = sha256(source).hexdigest()
    if not isinstance(history, dict) or history.get("sourceSha256") != source_sha:
        raise ValueError("History belongs to another document revision")
    if history.get("questionSha256") != sha256(question.encode()).hexdigest():
        raise ValueError("History belongs to another question")
    verdict = history.get("verdict")
    summary = history.get("analysis")
    certificate = history.get("indices")
    if verdict not in LABELS or not isinstance(summary, str) or not isinstance(certificate, list):
        raise ValueError("Invalid historical judgment")
    document = json.loads(source.decode())
    parts = document["sentences"]
    if (not isinstance(parts, list) or len(certificate) > 5
            or not all(type(i) is int and 0 <= i < len(parts) for i in certificate)
            or len(set(certificate)) != len(certificate)):
        raise ValueError("Invalid historical certificate indices")
    packet = {"sourceSha256": source_sha, "indices": certificate}
    anchor_packet = {"sourceSha256": source_sha, "indices": strict_observation_indices(summary, len(parts))}
    base = select_from_document(source, question, anchor_packet, packet)
    sentences = [p["text"] for p in parts]
    comparison = (retrieve_comparison_evidence(question, sentences, observation="OBS: " + observation_text(summary)) if not certificate else
                  {"status": "NOT_TRIGGERED", "reason": "NONEMPTY_CERTIFICATE", "indices": []})
    indices = comparison["indices"]
    if (not isinstance(indices, list) or len(indices) > 3 or
            not all(type(i) is int and 0 <= i < len(sentences) for i in indices) or len(set(indices)) != len(indices)):
        raise ValueError("Invalid comparison retrieval result")
    if bool(indices) != (comparison["status"] == "FOUND") or len(indices) > 1:
        raise ValueError("Ambiguous comparison result cannot change selection")
    if indices != [e["sentence_index"] for e in comparison.get("comparisons", [])]:
        raise ValueError("Comparison result lacks its matching measurement record")
    selected = list(dict.fromkeys(indices + base["selected"]))[:3]
    missing = gap_terms(question, summary, sentences)
    if verdict == "REFUTED":
        proof = verify_refutation(question, source, packet, verdict)
        status, reason = proof["status"], proof["reason"]
        if status not in {"REFUTED", "REVIEW_REQUIRED", "INSUFFICIENT"}:
            raise ValueError("Unexpected refutation disposition")
        if status == "REFUTED" and (not certificate or not set(certificate).issubset(selected)):
            status, reason = "REVIEW_REQUIRED", "CITED_BUNDLE_NOT_FULLY_PRESENT"
    else:
        proof = {}
        status, reason = "NOT_APPLICABLE", "NO_HISTORICAL_REFUTATION"
    if verdict != "REFUTED":
        queue = "NOT_A_REFUTATION"
    elif status == "REFUTED":
        queue = "DIRECT_COUNTEREVIDENCE"
    elif missing:
        queue = "REVIEW_CLAIM_COMPONENT_ABSENT_AS_WRITTEN"
        reason = "DECLARED_MISSING_COMPONENT_AND_NO_VERIFIED_CONTRADICTION"
    else:
        queue = "REVIEW_RELATION_OR_SCOPE"
    return {
        "sourceSha256": source_sha, "historicalVerdict": verdict, "certificate": certificate,
        "baseline": base["selected"], "selected": selected, "comparisonIndices": indices,
        "retrievalStatus": comparison["status"], "comparison": comparison,
        "refutationStatus": status, "refutationReason": reason, "refutationAudit": proof, "refutationQueue": queue,
        "lexicallyAbsentGapTerms": missing, "comparisonEvidenceUse": "RETRIEVAL_ONLY",
        "gapAudit": ("DECLARED_MISSING_TERM_ABSENT_FROM_SOURCE" if missing else "NO_MATCHED_LITERAL_GAP"),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Exact UTF-8 numbered evidence JSON")
    parser.add_argument("--question", required=True)
    parser.add_argument("--history", type=Path, required=True, help="Bound historical judgment JSON")
    args = parser.parse_args()
    try:
        result = repair_decision(args.source.read_bytes(), args.question, json.loads(args.history.read_bytes()))
    except (OSError, KeyError, TypeError, ValueError) as exc:
        parser.exit(2, f"Invalid input: {exc}\n")
    print(json.dumps(result, indent=2, sort_keys=True))
