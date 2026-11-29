"""Synthetic adversarial tests for comparison-only source retrieval."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).parent))

from comparison_evidence_repair import retrieve_comparison_evidence


class ComparisonEvidenceRepairTests(unittest.TestCase):
    def test_fraction_preserves_order_and_rate_denominator(self) -> None:
        result = retrieve_comparison_evidence(
            "Which group had higher response among patients?",
            ["Treatment had 12/100 response, whereas Patients Control had 8/100 response."],
        )
        found = result["comparisons"][0]
        self.assertEqual(result["status"], "FOUND")
        self.assertEqual(found["rate_denominator"], 100)
        self.assertEqual(found["measurements"], [
            {"group": "Treatment", "value": 0.12, "group_sample_size": None},
            {"group": "Patients Control", "value": 0.08, "group_sample_size": None},
        ])

    def test_per_population_proxy_is_family_only_and_preserves_order(self) -> None:
        sentence = "The early infant mortality was 29 in girls and 69 in boys per 1000 births."
        result = retrieve_comparison_evidence(
            "Is this hospitable environment suitable for female infants?",
            [sentence],
            observation="OBS: perinatal mortality differed; CLAIM: ignored",
        )
        found = result["comparisons"][0]
        self.assertEqual(found["measurements"], [
            {"group": "girls", "value": 29.0, "group_sample_size": None},
            {"group": "boys", "value": 69.0, "group_sample_size": None},
        ])
        self.assertEqual(found["proxy"]["status"], "FAMILY_ONLY_CAUSAL_NOT_ESTABLISHED")
        self.assertEqual(found["proxy"]["observation_measure_families"], ["mortality"])

    def test_proxy_rejects_adult_target_missing_obs_wrong_family_and_claim_contamination(self) -> None:
        sentence = "The early infant mortality was 29 in girls and 69 in boys per 1000 births."
        for observation, question, reason in [
            ("OBS: mortality", "Which environment is favorable and hospitable for older women?", "QUESTION_TARGET_MISMATCH"),
            ("", "Are these safe conditions for female infants?", "OBS_REQUIRED_FOR_QUALITATIVE_PROXY"),
            ("OBS: survival", "Are these safe conditions for female infants?", "OBS_ENDPOINT_FAMILY_MISMATCH"),
            ("OBS: weather; CLAIM: mortality", "Are these safe conditions for female infants?", "OBS_REQUIRED_FOR_QUALITATIVE_PROXY"),
        ]:
            self.assertEqual(retrieve_comparison_evidence(question, [sentence], observation=observation)["reason"], [reason])

    def test_group_n_is_not_rate_normalization(self) -> None:
        result = retrieve_comparison_evidence(
            "Which group had higher response?",
            ["Treatment had 12% response (n=100), whereas Control had 8% response (n=80)."],
        )
        found = result["comparisons"][0]
        self.assertIsNone(found["rate_denominator"])
        self.assertEqual([m["group_sample_size"] for m in found["measurements"]], [100, 80])

    def test_rejects_missing_rate_normalization_for_explicit_per_question(self) -> None:
        result = retrieve_comparison_evidence(
            "Which group had higher response per 1000 people?",
            ["Treatment had 12% response (n=100), whereas Control had 8% response (n=80)."],
        )
        self.assertEqual(result["reason"], ["RATE_NORMALIZATION_NOT_REPORTED"])

    def test_rejects_mean_unit_outcome_bundle_third_group_range_and_negation(self) -> None:
        result = retrieve_comparison_evidence("Which group had higher response?", [
            "Treatment mean response was 12, whereas Control mean response was 8.",
            "Treatment had 12% response (n=100), whereas Control had 8 mg/L response (n=100).",
            "Treatment had 12/100 response, whereas Control had 8/100 adverse events.",
            "Treatment + Control had 12/100 response, whereas Placebo had 8/100 response.",
            "The mortality was 1 in boys and 2 in girls per 100 births and 3 in adults.",
            "Treatment had 12-15/100 response, whereas Control had 8/100 response.",
        ])
        self.assertEqual(result["reason"], [
            "MEAN_ONLY", "UNIT_MISMATCH", "OUTCOME_MISMATCH", "AMBIGUOUS_GROUP_BUNDLE",
            "TOO_MANY_GROUP_MEASURES", "QUALIFIED_OR_RANGE_VALUE_UNSUPPORTED",
        ])
        negated = retrieve_comparison_evidence("Which group was not higher response?", ["Treatment had 12/100 response, whereas Control had 8/100 response."])
        self.assertEqual(negated["reason"], ["QUESTION_NEGATED_COMPARISON"])

    def test_two_normal_groups_joined_by_and_and_multiple_candidate_hold(self) -> None:
        direct = retrieve_comparison_evidence(
            "Which group had lower response?",
            ["Treatment had 12/100 response and Control had 8/100 response."],
        )
        self.assertEqual(direct["status"], "FOUND")
        many = retrieve_comparison_evidence("Which group had higher response?", [
            "Treatment had 12/100 response, whereas Control had 8/100 response.",
            "Drug had 10/100 response, whereas Placebo had 9/100 response.",
        ])
        self.assertEqual(many, {
            "status": "AMBIGUOUS_MULTIPLE_COMPARISONS", "indices": [], "comparisons": [],
            "reason": ["MULTIPLE_ELIGIBLE_COMPARISONS"],
        })

    def test_certificate_and_forbidden_inputs(self) -> None:
        skipped = retrieve_comparison_evidence("Which group had higher response?", ["Treatment had 12/100 response, whereas Control had 8/100 response."], certificate="EVIDENCE: 0")
        self.assertEqual(skipped["status"], "SKIPPED_CERTIFICATE_PRESENT")
        with self.assertRaises(TypeError):
            retrieve_comparison_evidence("Which group had higher response?", [], gold=True)
        with self.assertRaises(TypeError):
            retrieve_comparison_evidence("Which group had higher response?", [], case_id="fixture")


if __name__ == "__main__":
    unittest.main()
