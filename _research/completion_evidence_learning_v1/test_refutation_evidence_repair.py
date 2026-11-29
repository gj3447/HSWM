"""Synthetic minimal-pair tests for bounded direct-refutation verification."""

from __future__ import annotations

import hashlib
import json
import unittest

from refutation_evidence_repair import verify_refutation


QUESTION = "Does population a reduce outcome in treated adults?"
CLAIM = {
    "subject": "population a",
    "relation": "reduce",
    "object": "outcome",
    "scope": "treated adults",
    "polarity": "AFFIRMS",
}


def source(*sentences: str) -> bytes:
    return json.dumps({
        "sentences": [{"index": index, "text": text} for index, text in enumerate(sentences)]
    }, ensure_ascii=False).encode("utf-8")


def certificate(source_bytes: bytes, sentences: list[str], indexes: list[int], **changes):
    value = {
        "sourceSha256": hashlib.sha256(source_bytes).hexdigest(),
        "indices": list(indexes),
    }
    value.update(changes)
    return value


class RefutationEvidenceRepairTests(unittest.TestCase):
    def verify(self, sentences: list[str], indexes: list[int], verdict: str = "REFUTED", **changes):
        bytes_ = source(*sentences)
        return verify_refutation(QUESTION, bytes_, certificate(bytes_, sentences, indexes, **changes), verdict)

    def test_minimum_certificate_direct_opposite_polarity_needs_actual_source_phrase_and_hash(self) -> None:
        sentences = ["population a does not reduce outcome in treated adults."]
        result = self.verify(sentences, [0])
        self.assertEqual((result["status"], result["reason"]), ("REFUTED", "DIRECT_OPPOSITE_POLARITY"))
        self.assertEqual(result["checked_indices"], [0])
        self.assertEqual(result["recorded_historical_verdict"], "REFUTED")
        self.assertEqual(len(result["checked_quote_sha256"][0]), 64)

    def test_explicit_exclusion_is_directly_recognized(self) -> None:
        raw = source("The amber unit is excluded from set A.")
        result = verify_refutation("The amber unit is included in set A.", raw, certificate(raw, [], [0]), "REFUTED")
        self.assertEqual((result["status"], result["reason"]), ("REFUTED", "DIRECT_EXPLICIT_EXCLUSION"))

    def test_positive_negative_and_same_negative_polarity_are_not_confused(self) -> None:
        positive = self.verify(["population a does reduce outcome in treated adults."], [0])
        negative_question = "Does population a not reduce outcome in treated adults?"
        bytes_ = source("population a does not reduce outcome in treated adults.")
        same_negative = verify_refutation(negative_question, bytes_, certificate(bytes_, [], [0]), "REFUTED")
        opposite_bytes = source("population a does reduce outcome in treated adults.")
        opposite_negative = verify_refutation(negative_question, opposite_bytes, certificate(opposite_bytes, [], [0]), "REFUTED")
        self.assertEqual(positive["status"], "INSUFFICIENT")
        self.assertEqual(same_negative["status"], "INSUFFICIENT")
        self.assertEqual(opposite_negative["status"], "REFUTED")

    def test_unmentioned_wrong_object_role_exchange_and_scope_change_do_not_refute(self) -> None:
        cases = [
            ("another population does not reduce another outcome in treated adults.", "CITATION_DOES_NOT_DIRECTLY_CONTRADICT_QUESTION"),
            ("population a does not reduce different outcome in treated adults.", "CITATION_DOES_NOT_DIRECTLY_CONTRADICT_QUESTION"),
            ("outcome does not reduce population a in treated adults.", "CITATION_DOES_NOT_DIRECTLY_CONTRADICT_QUESTION"),
            ("population a does not reduce outcome in untreated adults.", "CITATION_DOES_NOT_DIRECTLY_CONTRADICT_QUESTION"),
        ]
        for text, reason in cases:
            with self.subTest(reason=reason):
                result = self.verify([text], [0])
                self.assertEqual((result["status"], result["reason"]), ("INSUFFICIENT", reason))

    def test_qualified_negation_requires_review(self) -> None:
        result = self.verify(["population a does not always reduce outcome in treated adults."], [0])
        self.assertEqual((result["status"], result["reason"]), ("REVIEW_REQUIRED", "QUALIFIED_NEGATION_REQUIRES_REVIEW"))

    def test_modal_conditional_and_quoted_statements_require_review(self) -> None:
        for text in (
            "population a may not reduce outcome in treated adults.",
            "if measured, population a did not reduce outcome in treated adults.",
            '"population a did not reduce outcome in treated adults."',
        ):
            with self.subTest(text=text):
                self.assertEqual(self.verify([text], [0])["status"], "REVIEW_REQUIRED")

    def test_tense_and_numeric_comparator_changes_require_review(self) -> None:
        for question, text in (
            ("The valve was open.", "The valve is not open."),
            (QUESTION, "population a does not reduce outcome < 0.5 in treated adults."),
            (QUESTION, "population a does not reduce outcome -1 in treated adults."),
        ):
            with self.subTest(question=question, text=text):
                bytes_ = source(text)
                self.assertEqual(
                    verify_refutation(question, bytes_, certificate(bytes_, [], [0]), "REFUTED")["status"],
                    "REVIEW_REQUIRED",
                )

    def test_same_source_affirmative_and_negative_pair_requires_review(self) -> None:
        result = self.verify([
            "population a does reduce outcome in treated adults.",
            "population a does not reduce outcome in treated adults.",
        ], [1])
        self.assertEqual(
            (result["status"], result["reason"]),
            ("REVIEW_REQUIRED", "CONFLICTING_DIRECT_SOURCE_STATEMENTS"),
        )

    def test_modified_source_and_forged_quote_are_rejected(self) -> None:
        sentences = ["population a does not reduce outcome in treated adults."]
        original = source(*sentences)
        altered = source("population a does reduce outcome in treated adults.")
        stale = certificate(original, sentences, [0])
        result = verify_refutation(QUESTION, altered, stale, "REFUTED")
        self.assertEqual((result["status"], result["reason"]), ("REVIEW_REQUIRED", "SOURCE_SHA256_MISMATCH"))
        forged = {
            **certificate(original, sentences, [0]),
            "question_sha256": hashlib.sha256(QUESTION.encode("utf-8")).hexdigest(),
            "claim": {**CLAIM, "polarity": "DENIES"},
            "citations": [{
                "sentence_index": 0,
                "quote_sha256": hashlib.sha256(sentences[0].encode("utf-8")).hexdigest(),
            }],
        }
        self.assertEqual(
            verify_refutation(QUESTION, original, forged, "REFUTED")["reason"],
            "CERTIFICATE_SCHEMA_INVALID",
        )

    def test_non_refuted_historical_verdict_is_preserved_without_verification_claim(self) -> None:
        result = self.verify(["population a does not reduce outcome in treated adults."], [0], verdict="SUPPORTED")
        self.assertEqual((result["status"], result["reason"]), ("NOT_REVIEWED", "HISTORICAL_VERDICT_NOT_TARGETED"))
        self.assertEqual(result["recorded_historical_verdict"], "SUPPORTED")

    def test_schema_and_source_format_failures_require_review(self) -> None:
        result = verify_refutation(QUESTION, b"not json", {}, "REFUTED")
        self.assertEqual((result["status"], result["reason"]), ("REVIEW_REQUIRED", "SOURCE_BYTES_INVALID"))
        bytes_ = source("population a does not reduce outcome in treated adults.")
        bad = {**certificate(bytes_, ["population a does not reduce outcome in treated adults."], [0]), "claim": {"source": "invented"}}
        self.assertEqual(verify_refutation(QUESTION, bytes_, bad, "REFUTED")["reason"], "CERTIFICATE_SCHEMA_INVALID")

    def test_api_has_no_gold_or_model_result_parameter(self) -> None:
        bytes_ = source("population a does not reduce outcome in treated adults.")
        cert = certificate(bytes_, ["population a does not reduce outcome in treated adults."], [0])
        with self.assertRaises(TypeError):
            verify_refutation(QUESTION, bytes_, cert, "REFUTED", gold="REFUTED")
        with self.assertRaises(TypeError):
            verify_refutation(QUESTION, bytes_, cert, "REFUTED", model_score=1.0)

    def test_minimum_runner_certificate_checks_actual_sentence(self) -> None:
        sentences = ["population a does not reduce outcome in treated adults."]
        bytes_ = source(*sentences)
        minimum = {
            "sourceSha256": hashlib.sha256(bytes_).hexdigest(),
            "indices": [0],
        }
        result = verify_refutation(QUESTION, bytes_, minimum, "REFUTED")
        self.assertEqual((result["status"], result["reason"], result["checked_indices"]), ("REFUTED", "DIRECT_OPPOSITE_POLARITY", [0]))


if __name__ == "__main__":
    unittest.main()
