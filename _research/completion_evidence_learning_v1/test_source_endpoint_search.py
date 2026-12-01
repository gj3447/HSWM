"""Synthetic checks for source-endpoint search."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from source_endpoint_search import resolve_endpoint


class EndpointSearchTests(unittest.TestCase):
    def test_compound_only_holds(self) -> None:
        result = resolve_endpoint(
            "People with condition A progress to death at the same rate as people without condition A.",
            [
                "The main outcome was time to complication or death.",
                "The adjusted hazard ratio was 0.80 (0.60 to 1.05) for progression to complication or death.",
            ],
            [0, 1],
        )
        self.assertEqual(result["status"], "HOLD_COMPOUND_ENDPOINT_ONLY")

    def test_context_composite_and_death_alone_resolve(self) -> None:
        sentences = [
            "The primary endpoint was time to complication or death, with death alone also measured.",
            "For participants with exposure compared with those without, the adjusted hazard ratio was 0.80 (0.60 to 1.05) for progression to complication or death.",
            "Adjusted hazards ratios for other endpoints were 0.59 (0.44 to 0.79) for progression to death.",
        ]
        result = resolve_endpoint(
            "People with exposure progress to death at the same rate as people without exposure.",
            sentences,
            [0, 1, 2],
        )
        self.assertEqual(result["status"], "FOUND_OBSERVATIONAL_DEATH_ALONE")
        self.assertEqual(result["measurement_index"], 2)
        self.assertEqual(result["comparison_context_index"], 1)
        self.assertEqual(result["hazard_ratio"], 0.59)
        self.assertEqual(
            result["confidence_interval"], {"lower": 0.44, "upper": 0.79, "contains_null": False}
        )
        self.assertEqual(result["scope"]["causal_status"], "NOT_ESTABLISHED")

    def test_prior_context_provenance_is_recorded(self) -> None:
        sentences = [
            "For participants with exposure compared with those without, the adjusted hazard ratio was 0.80 (0.60 to 1.05) for progression to complication or death.",
            "Adjusted hazards ratios for other endpoints were 0.70 (0.50 to 0.90) for death alone.",
        ]
        result = resolve_endpoint("Exposure and no exposure have the same death rate.", sentences, [0, 1])
        self.assertEqual(result["status"], "FOUND_OBSERVATIONAL_DEATH_ALONE")
        self.assertEqual(result["comparison_context_index"], 0)
        self.assertEqual(result["scope"]["provenance_indexes"], [0, 1])

    def test_claim_with_a_different_reference_group_is_held(self):
        result = resolve_endpoint(
            "People with exposure have the same death rate as people without housing.",
            [
                "For exposure compared with no exposure, the adjusted hazard ratio was 0.70 (0.50 to 0.90) for death alone."
            ],
            [0],
        )
        self.assertIsNone(result["measurement_index"])

    def test_null_ci_and_missing_context_hold(self) -> None:
        null = resolve_endpoint(
            "Exposure and no exposure have the same death rate.",
            [
                "For exposure compared with no exposure, the adjusted hazard ratio was 0.90 (0.70 to 1.10) for death alone."
            ],
            [0],
        )
        self.assertEqual(null["status"], "HOLD_CI_INCLUDES_NULL")
        missing = resolve_endpoint(
            "Exposure and no exposure have the same death rate.",
            ["The adjusted hazard ratio was 0.70 (0.50 to 0.90) for death alone."],
            [0],
        )
        self.assertEqual(missing["status"], "HOLD_COMPARISON_CONTEXT_MISSING")

    def test_unrelated_endpoint_and_invalid_citation_are_rejected(self) -> None:
        result = resolve_endpoint(
            "Exposure and no exposure have the same death rate.",
            [
                "For exposure compared with no exposure, the adjusted hazard ratio was 0.70 (0.50 to 0.90) for symptom relief."
            ],
            [0],
        )
        self.assertEqual(result["status"], "HOLD_DEATH_ALONE_MEASURE_MISSING")
        with self.assertRaisesRegex(ValueError, "Invalid cited indexes"):
            resolve_endpoint("Exposure and no exposure have the same death rate.", ["text"], [1])

    def test_competing_results_group_swap_and_actual_perturbations_hold(self) -> None:
        multiple = resolve_endpoint(
            "Exposure and no exposure have the same death rate.",
            [
                "For exposure compared with no exposure, the adjusted hazard ratio was 0.70 (0.50 to 0.90) for death alone.",
                "For exposure compared with no exposure, the adjusted hazard ratio was 0.60 (0.40 to 0.80) for progression to death.",
            ],
            [0, 1],
        )
        self.assertEqual(multiple["status"], "HOLD_MULTIPLE_DEATH_ALONE_MEASURES")

    @unittest.skipUnless(
        Path(".hswm-local/refutation-alignment-20261201/verified-inputs.json").is_file(),
        "private verified inputs are not hydrated",
    )
    def test_actual_observable_endpoint_and_two_perturbations(self) -> None:
        source = json.loads(
            Path(".hswm-local/refutation-alignment-20261201/verified-inputs.json").read_text()
        )
        question, sentences = source["inputs"]["scifact-925-17077004"]
        self.assertEqual(resolve_endpoint(question, sentences, [4, 7, 8])["measurement_index"], 8)
        removed = list(sentences)
        removed[8] = ""
        self.assertNotEqual(
            resolve_endpoint(question, removed, [4, 7])["status"], "FOUND_OBSERVATIONAL_DEATH_ALONE"
        )
        swapped = list(sentences)
        swapped[7] = (
            swapped[7]
            .replace("stable partnership", "unrelated category")
            .replace("those without", "another category")
        )
        self.assertNotEqual(
            resolve_endpoint(question, swapped, [4, 7, 8])["status"], "FOUND_OBSERVATIONAL_DEATH_ALONE"
        )


if __name__ == "__main__":
    unittest.main()
