"""Regression tests for source-return selection, without model or outcome inputs."""

from __future__ import annotations

import unittest

from source_return_selection import select_indices


class SourceReturnSelectionTests(unittest.TestCase):
    def test_summary_indexes_are_valid_deduplicated_and_first_seen(self) -> None:
        selected = select_indices(
            "irrelevant",
            "References [2, 0], [2], [9], [1%], [group 1], and [1].",
            ["zero", "one", "two"],
        )
        self.assertEqual(selected["summary_only"], [2, 0, 1])
        self.assertEqual(selected["summary_return"], [2, 0, 1])

    def test_summary_only_does_not_depend_on_question(self) -> None:
        sentences = ["alpha source", "beta source", "gamma source"]
        left = select_indices("alpha", "Use [2, 0].", sentences)
        right = select_indices("gamma beta", "Use [2, 0].", sentences)
        self.assertEqual(left["summary_only"], right["summary_only"])

    def test_source_only_does_not_depend_on_summary(self) -> None:
        sentences = ["alpha alpha", "alpha beta", "beta beta"]
        left = select_indices("alpha", "Use [2].", sentences)
        right = select_indices("alpha", "A percentage 99% and group result.", sentences)
        self.assertEqual(left["source_only"], right["source_only"])

    def test_summary_return_prioritizes_summary_then_fills_from_source(self) -> None:
        selected = select_indices(
            "orchid habitat",
            "The prior summary cites [1].",
            ["orchid habitat forest", "unrelated sentence", "orchid habitat"],
            limit=3,
        )
        self.assertEqual(selected["summary_only"], [1])
        self.assertEqual(selected["source_only"], [2, 0, 1])
        self.assertEqual(selected["summary_return"], [1, 2, 0])

    def test_bm25_ties_choose_lower_current_sentence_index(self) -> None:
        selected = select_indices("alpha", "", ["alpha", "alpha", "beta"], limit=2)
        self.assertEqual(selected["source_only"], [0, 1])

    def test_bm25_uses_unique_ascii_query_terms(self) -> None:
        selected = select_indices("ALPHA alpha 42 42 한글", "", ["alpha 42", "alpha", "42"], limit=3)
        self.assertEqual(selected["source_only"], [0, 1, 2])

    def test_empty_source_and_zero_score_ties(self) -> None:
        self.assertEqual(select_indices("alpha", "[0]", [], limit=3), {
            "summary_only": [], "summary_return": [], "source_only": [],
        })
        selected = select_indices("missing", "", ["alpha", "beta"])
        self.assertEqual(selected["source_only"], [0, 1])
        self.assertEqual(selected["summary_return"], [0, 1])

    def test_limit_and_input_results_are_independent_lists(self) -> None:
        selected = select_indices("alpha", "[0]", ["alpha", "alpha"], limit=1)
        self.assertEqual(selected, {"summary_only": [0], "summary_return": [0], "source_only": [0]})
        selected["summary_only"].append(99)
        self.assertEqual(selected["summary_return"], [0])
        self.assertEqual(selected["source_only"], [0])

    def test_public_api_has_no_group_order_or_result_input(self) -> None:
        with self.assertRaises(TypeError):
            select_indices("alpha", "", ["alpha"], groups=["heldout"])
        with self.assertRaises(TypeError):
            select_indices("alpha", "", ["alpha"], result=True)
        with self.assertRaises(TypeError):
            select_indices("alpha", "", ["alpha"], order=[0])

    def test_zero_limit_keeps_no_indexes(self) -> None:
        for chosen in select_indices("alpha", "[0]", ["alpha"], limit=0).values():
            self.assertEqual(chosen, [])

    def test_invalid_limit_is_rejected(self) -> None:
        for limit in (-1, True, 1.5):
            with self.assertRaises(ValueError):
                select_indices("alpha", "", ["alpha"], limit=limit)


if __name__ == "__main__":
    unittest.main()
