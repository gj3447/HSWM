import unittest

from compare_open_nli import decision
from grade_open_comparison import HOLD, grounded, paired, queue_counts, reference_score


class OpenComparisonTests(unittest.TestCase):
    def test_truncation_and_ties_remain_visible(self):
        scores = {"entailment": 0.5, "contradiction": 0.5, "neutral": 0.0, "truncated": False}
        result = decision(scores)
        self.assertEqual((result["argmax"], result["truncationDisposition"]), (HOLD, "HOLD_TIED_ARGMAX"))
        result = decision({**scores, "entailment": 0.9, "contradiction": 0.1, "truncated": True})
        self.assertEqual(
            (result["argmax"], result["truncationDisposition"]), ("SUPPORTED", "HOLD_TRUNCATED_UNREAD")
        )

    def test_paired_disagreements_and_abstention_denominator(self):
        cases = {"a": {"gold": "REFUTED"}, "b": {"gold": "INSUFFICIENT"}, "c": {"gold": "SUPPORTED"}}
        first = {"a": "REFUTED", "b": HOLD, "c": "SUPPORTED"}
        second = {"a": "REFUTED", "b": "INSUFFICIENT", "c": "INSUFFICIENT"}
        paired_scores = paired(cases, first, second, cases)
        self.assertEqual(
            (paired_scores["bothCorrect"], paired_scores["firstOnly"], paired_scores["secondOnly"]), (1, 1, 1)
        )
        self.assertEqual(reference_score(cases, first, cases)["accuracy"], 2 / 3)
        self.assertIsNone(queue_counts([], cases, cases)["precision"])

    def test_grounded_requires_the_original_group_or_empty_certificate(self):
        cases = {
            "r": {"gold": "REFUTED", "rationales": [[1, 2]]},
            "u": {"gold": "INSUFFICIENT", "rationales": []},
        }
        self.assertTrue(grounded("r", "REFUTED", [0, 1, 2], cases))
        self.assertFalse(grounded("r", "REFUTED", [2], cases))
        self.assertFalse(grounded("u", "INSUFFICIENT", [1], cases))
        self.assertTrue(grounded("u", "INSUFFICIENT", [], cases))
