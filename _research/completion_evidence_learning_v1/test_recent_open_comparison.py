"""Regression tests for published-label normalization and the abstention denominator."""

import unittest

from compare_2026_author_predictions import LABEL, macro_f1
from grade_gemma4_dev import macro


class RecentComparisonTest(unittest.TestCase):
    def test_author_vocabulary(self):
        labels = [LABEL[name] for name in ("SUPPORTED", "CONTRADICTED", "NOT ENOUGH EVIDENCE")]
        self.assertEqual(labels, ["SUPPORTED", "REFUTED", "INSUFFICIENT"])
        self.assertEqual(macro_f1(labels, labels), 1.0)

    def test_hold_is_a_missed_reference(self):
        refs = ["SUPPORTED", "REFUTED", "INSUFFICIENT"]
        cases = {k: {"gold": k} for k in refs}
        score = macro(refs, dict(zip(refs, ["SUPPORTED", "HOLD", "INSUFFICIENT"])), cases)
        self.assertEqual(score["perClass"]["REFUTED"]["recall"], 0.0)
        self.assertAlmostEqual(score["macroF1"], 2 / 3)

    def test_absent_class_has_zero_weighted_score_in_fixed_three_classes(self):
        self.assertAlmostEqual(macro_f1(["SUPPORTED"], ["SUPPORTED"]), 1 / 3)
