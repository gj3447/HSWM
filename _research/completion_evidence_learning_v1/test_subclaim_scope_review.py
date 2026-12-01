"""Synthetic source-bound tests for subclaim scope review records."""

from __future__ import annotations

import hashlib
import json
import unittest

from subclaim_scope_review import resolve_reviewed_subclaim, review_subclaim_scope


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


CLAIM = "claim-alpha or claim-beta"
SENTENCES = ["opposed observation", "scope limitation", "role order variant"]


def source() -> bytes:
    return json.dumps(
        {"sentences": [{"index": index, "text": text} for index, text in enumerate(SENTENCES)]}
    ).encode("utf-8")


def subclaim(identifier: str, start: int, end: int, citations: list[int], direction: str = "OPPOSES") -> dict:
    return {
        "id": identifier,
        "claim_span": {"start": start, "end": end, "sha256": digest(CLAIM[start:end].encode())},
        "citations": [
            {"sentence_index": index, "sha256": digest(SENTENCES[index].encode())} for index in citations
        ],
        "direction": direction,
        "role_digest": digest((identifier + "-roles").encode()),
        "scope_digest": digest((identifier + "-scope").encode()),
    }


def record() -> dict:
    source_bytes = source()
    return {
        "claim_sha256": digest(CLAIM.encode()),
        "source_sha256": digest(source_bytes),
        "subclaims": [
            subclaim("part-a", 0, 11, [0]),
            subclaim("part-b", 15, 25, [1], "LIMITS"),
        ],
        "or_alternatives": [["part-a"], ["part-b"]],
        "counterexamples": [
            {"kind": "role-order-variant", "subclaim_ids": ["part-a"]},
            {"kind": "scope-branch-variant", "subclaim_ids": ["part-b"]},
        ],
    }


class SubclaimScopeReviewTests(unittest.TestCase):
    def test_source_bound_or_record_stays_human_review(self) -> None:
        result = review_subclaim_scope(CLAIM.encode(), source(), record())
        self.assertEqual(
            (result["status"], result["transition"], result["automatic_refutation"]),
            (
                "REVIEW_REQUIRED",
                "STOP_FOR_HUMAN_SCOPE_REVIEW",
                False,
            ),
        )
        self.assertEqual([item["id"] for item in result["subclaims"]], ["part-a", "part-b"])
        self.assertEqual(result["or_alternatives"], [["part-a"], ["part-b"]])
        self.assertNotIn("opposed observation", repr(result))

    def test_repeated_evaluation_is_stable_and_does_not_promote(self) -> None:
        first = review_subclaim_scope(CLAIM.encode(), source(), record())
        second = review_subclaim_scope(CLAIM.encode(), source(), record())
        self.assertEqual(first, second)
        self.assertFalse(second["automatic_refutation"])

    def test_claim_source_span_and_citation_tampering_are_rejected(self) -> None:
        changed_claim = CLAIM + " extra"
        with self.assertRaises(ValueError):
            review_subclaim_scope(changed_claim.encode(), source(), record())
        bad = record()
        bad["subclaims"][0]["claim_span"]["sha256"] = "0" * 64
        with self.assertRaises(ValueError):
            review_subclaim_scope(CLAIM.encode(), source(), bad)
        bad = record()
        bad["subclaims"][0]["citations"][0]["sha256"] = "0" * 64
        with self.assertRaises(ValueError):
            review_subclaim_scope(CLAIM.encode(), source(), bad)

    def test_or_and_counterexample_binding_rejects_unknown_and_duplicate_ids(self) -> None:
        bad = record()
        bad["or_alternatives"] = [["unknown"]]
        with self.assertRaises(ValueError):
            review_subclaim_scope(CLAIM.encode(), source(), bad)
        bad = record()
        bad["counterexamples"][0]["subclaim_ids"] = ["part-a", "part-a"]
        with self.assertRaises(ValueError):
            review_subclaim_scope(CLAIM.encode(), source(), bad)

    def test_caller_flags_and_case_ids_are_not_accepted(self) -> None:
        bad = record()
        bad["automatic_refutation"] = True
        with self.assertRaises(ValueError):
            review_subclaim_scope(CLAIM.encode(), source(), bad)
        with self.assertRaises(TypeError):
            review_subclaim_scope(CLAIM.encode(), source(), record(), case_id="case-542")

    def test_unknown_or_mismatched_reviewed_input_holds_without_promotion(self) -> None:
        unknown = resolve_reviewed_subclaim(CLAIM, SENTENCES, "0" * 64)
        self.assertEqual(
            (unknown["status"], unknown["conclusion"], unknown["automatic_refutation"]),
            (
                "HOLD",
                "INSUFFICIENT",
                False,
            ),
        )
        invalid = resolve_reviewed_subclaim(CLAIM, ["changed source"], "a" * 64)
        self.assertEqual((invalid["status"], invalid["reason"]), ("HOLD", "NO_UNIQUE_REVIEWED_ANNOTATION"))


if __name__ == "__main__":
    unittest.main()
