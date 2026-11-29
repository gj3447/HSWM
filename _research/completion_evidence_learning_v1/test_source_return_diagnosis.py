"""Adversarial tests for evaluator semantics and exploratory expansion controls."""

import unittest

from source_return_challenger import select_challenger
from source_return_diagnosis import diagnose_case, observation_indices, package_indices, recovered, source_window
from source_return_rank_trace import rank_trace


def legacy_window(summary, size, lexical):
    indexes = observation_indices(summary, size)
    result = source_window("a"*64, size, lexical, {"sourceSha256": "a"*64, "indices": indexes})
    return result["anchors"], result["pool"], result["selected"]


class DiagnosisTests(unittest.TestCase):
    def test_invalid_or_stale_typed_pointer_returns_exact_lexical_fallback(self):
        for pointer, status in (
            ({"sourceSha256": "b"*64, "indices": [2]}, "SOURCE_VERSION_MISMATCH"),
            ({"sourceSha256": "a"*64, "indices": [9]}, "INVALID_SENTENCE_POINTER"),
            ({"sourceSha256": "a"*64, "indices": [True]}, "INVALID_SENTENCE_POINTER"),
        ):
            result = source_window("a"*64, 5, [4, 0, 1], pointer)
            self.assertEqual((result["status"], result["selected"]), (status, [4, 0, 1]))

    def test_alternatives_and_conjunction_are_distinct(self):
        self.assertTrue(recovered([1, 4], [[1, 4], [2, 3]]))
        self.assertFalse(recovered([1, 3], [[1, 4], [2, 3]]))
        self.assertIsNone(recovered([], []))

    def test_gold_is_not_needed_for_observation_expansion(self):
        # The alternative format recovers the index only from the OBS section.
        anchors, pool, actual = legacy_window("OBS: source (3); CLAIM: [5]; GAP: [1]", 7, [0, 1, 6])
        self.assertEqual(anchors, [3])
        self.assertEqual(pool, [0, 1, 2, 3, 4, 6])
        self.assertEqual(actual, [3, 2, 4])

    def test_claim_only_and_invalid_bounds(self):
        self.assertEqual(legacy_window("CLAIM: OBS: [4]", 5, [0]), ([], [0], [0]))
        anchors, pool, _ = legacy_window("OBS: [0, 0, 99]", 4, [1])
        self.assertEqual((anchors, pool), ([0], [0, 1]))

    def test_parenthesized_measurement_is_a_false_anchor(self):
        question = "orchid species"
        sentences = ["orchid species"] + ["unrelated"] * 4
        _, _, selected = legacy_window("OBS: replicate count (3)", 5, [0, 1, 2])
        self.assertFalse(recovered(selected, [[0]]))
        self.assertTrue(recovered(rank_trace(question, "", sentences)["selections"]["source_only"], [[0]]))

    def test_challenger_rejects_nested_obs_and_untagged_claim_leak(self):
        sentences = ["reference orchid", "reference moss"]
        for contaminated in ("CLAIM: OBS: moss", "GAP: OBS: moss"):
            self.assertEqual(select_challenger("reference", contaminated, sentences)["input"]["obs_token_count"], 0)
        plain = select_challenger("reference", "OBS: orchid", sentences)
        corrupted = select_challenger("reference", "OBS: orchid CLAIM: moss GAP: moss", sentences)
        self.assertEqual(plain["selected"], corrupted["selected"])

    def test_source_order_is_a_tie_breaker_not_semantic_evidence(self):
        sentences = ["alice precedes bob", "bob precedes alice"]
        for order in (sentences, sentences[::-1]):
            ranked = rank_trace("alice precedes bob", "", order, 1)
            self.assertEqual(ranked["selections"]["source_only"], [0])
        self.assertNotEqual(sentences[0], sentences[::-1][0])

    def test_oracle_does_not_exceed_three_and_null_is_not_failure(self):
        sentences = ["alpha", "beta", "gamma", "delta"]
        trace = rank_trace("alpha", "OBS: [3]", sentences)
        def diagnose(groups):
            return diagnose_case("alpha", "OBS: [3]", sentences, groups, trace["sentences"], trace["selections"],
                                 {"anchors": [], "pool": trace["selections"]["source_only"], "status": "SOURCE_VERSION_MATCH"})
        impossible = diagnose([[0, 1, 2, 3]])
        self.assertFalse(impossible["expandedPoolOracleAt3"])
        self.assertFalse(impossible["injectedGoldAnchorComplete"])
        self.assertIsNone(diagnose([])["expandedPoolOracleAt3"])

    def test_multiple_reference_groups_use_best_attainable_depth(self):
        sentences = ["a", "b", "c", "d"]
        trace = rank_trace("a", "", sentences)
        diag = diagnose_case("a", "", sentences, [[0, 3], [2]], trace["sentences"], trace["selections"],
                                 {"anchors": [], "pool": trace["selections"]["source_only"], "status": "SOURCE_VERSION_MATCH"})
        self.assertEqual(diag["minimumRawDepth"], 3)
        self.assertEqual(len(diag["matchedDepthPool"]), len(diag["expandedPool"]))

    def test_out_of_bounds_duplicate_or_boolean_outputs_rejected(self):
        for values in ([0, 0], [3], [True], [0, 1, 2, 3]):
            with self.assertRaises(ValueError):
                package_indices(values, 3, 3)


if __name__ == "__main__":
    unittest.main()
