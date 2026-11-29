"""Synthetic contract tests for hswm-source-return-challenger/v1."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).parent))

from source_return_challenger import REGISTRATION, select_challenger


class SourceReturnChallengerTests(unittest.TestCase):
    def test_trace_excludes_sentence_and_summary_text(self) -> None:
        result = select_challenger("orchid habitat", "OBS: shaded forest; CLAIM: SECRET_CLAIM", ["orchid habitat shaded forest"])
        serialized = repr(result)
        self.assertNotIn("shaded forest", serialized)
        self.assertNotIn("SECRET_CLAIM", serialized)
        self.assertEqual(result["registration"], REGISTRATION)
        self.assertEqual(result["selected"][0]["sentence_index"], 0)

    def test_obs_extract_ignores_claim_and_gap(self) -> None:
        sentences = ["moss grows near water", "orchid grows near water"]
        safe = select_challenger("where grows", "OBS: moss; CLAIM: orchid; GAP: hidden", sentences, limit=1)
        changed = select_challenger("where grows", "OBS: moss; CLAIM: secret secret secret; GAP: orchid", sentences, limit=1)
        self.assertEqual(safe["selected"], changed["selected"])
        self.assertEqual(safe["selected"][0]["sentence_index"], 0)

    def test_empty_summary_is_a_source_only_run(self) -> None:
        sentences = ["orchid habitat forest", "river habitat"]
        empty = select_challenger("orchid habitat", "", sentences, limit=2)
        malformed = select_challenger("orchid habitat", "CLAIM: orchid; GAP: unknown", sentences, limit=2)
        self.assertEqual(empty["input"]["obs_token_count"], 0)
        self.assertEqual(empty["selected"], malformed["selected"])

    def test_number_and_negation_markers_are_explicit(self) -> None:
        numbers = select_challenger("does dose 42 reduce effect", "", ["dose 17 reduces effect", "dose 42 reduces effect"], limit=2)
        self.assertEqual(numbers["selected"][0]["sentence_index"], 1)
        self.assertEqual(numbers["selected"][0]["scores"]["numeric_or_negation_match"], 1.0)
        negation = select_challenger("was no effect observed", "", ["an effect was observed", "no effect was observed"], limit=2)
        self.assertEqual(negation["selected"][0]["sentence_index"], 1)
        self.assertEqual(negation["selected"][0]["scores"]["numeric_or_negation_match"], 1.0)

    def test_role_exchange_is_lexical_and_deterministic(self) -> None:
        sentences = ["alpha inhibits beta", "beta inhibits alpha"]
        result = select_challenger("alpha inhibits beta", "", sentences, limit=2)
        self.assertEqual([item["sentence_index"] for item in result["selected"]], [0, 1])
        first = result["trace"][0]["candidates"]
        self.assertEqual(first[0]["scores"]["final"], first[1]["scores"]["final"])
        self.assertEqual(first[0]["sentence_index"], 0)

    def test_greedy_diversity_penalizes_near_duplicate_after_first_choice(self) -> None:
        result = select_challenger(
            "orchid habitat forest",
            "",
            ["orchid habitat forest shade", "orchid habitat forest shade canopy", "orchid habitat forest river wetland"],
            limit=3,
        )
        self.assertEqual(result["selected"][0]["sentence_index"], 0)
        step_two = {row["sentence_index"]: row for row in result["trace"][1]["candidates"]}
        self.assertGreater(step_two[1]["scores"]["diversity_penalty"], step_two[2]["scores"]["diversity_penalty"])
        self.assertEqual(result["selected"][1]["sentence_index"], 2)

    def test_empty_inputs_and_zero_limit_are_safe(self) -> None:
        self.assertEqual(select_challenger("", "", [], limit=3)["selected"], [])
        none = select_challenger("orchid", "OBS: orchid", ["orchid"], limit=0)
        self.assertEqual(none["selected"], [])
        self.assertEqual(none["trace"], [])

    def test_invalid_inputs_are_rejected(self) -> None:
        with self.assertRaises(TypeError):
            select_challenger("q", "s", ["a"], gold=True)
        with self.assertRaises(ValueError):
            select_challenger("q", "s", ["a"], limit=-1)
        with self.assertRaises(TypeError):
            select_challenger("q", "s", [1])


if __name__ == "__main__":
    unittest.main()
