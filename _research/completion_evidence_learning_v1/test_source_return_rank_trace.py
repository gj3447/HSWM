"""Regression tests for rank_trace with no model or outcome inputs."""

from __future__ import annotations

import json
import unittest

from source_return_rank_trace import rank_trace
from source_return_selection import select_indices


class SourceReturnRankTraceTests(unittest.TestCase):
    def trace(self, question: str, summary: str, sentences: list[str], limit: int = 3) -> dict:
        value = rank_trace(question, summary, sentences, limit)
        self.assertEqual(value["selections"], select_indices(question, summary, sentences, limit))
        json.dumps(value, ensure_ascii=False, sort_keys=True)
        return value

    def test_sentence_text_is_hashed_not_logged(self) -> None:
        sentence = "sensitive original sentence is not trace output"
        trace = self.trace("sensitive", "", [sentence])
        self.assertNotIn(sentence, json.dumps(trace, ensure_ascii=False))
        self.assertEqual(len(trace["sentences"][0]["sentence_sha256"]), 64)

    def test_ties_keep_lower_index_rank(self) -> None:
        trace = self.trace("alpha", "", ["alpha", "alpha", "beta"], 2)
        self.assertEqual(trace["selections"]["source_only"], [0, 1])
        self.assertEqual([row["rank"] for row in trace["sentences"]], [1, 2, 3])
        self.assertEqual(trace["sentences"][2]["reason"]["source_only"], "rejected_rank_exceeds_limit")

    def test_duplicate_and_out_of_range_citations_have_explicit_reasons(self) -> None:
        trace = self.trace("alpha", "[1, 1], [7], [0]", ["alpha", "beta"], 3)
        self.assertEqual(trace["selections"]["summary_only"], [1, 0])
        self.assertEqual([row["reason"] for row in trace["anchors"]], [
            "selected_anchor", "rejected_duplicate", "rejected_out_of_range", "selected_anchor",
        ])

    def test_full_anchor_set_can_exclude_higher_scoring_candidate(self) -> None:
        trace = self.trace("orchid habitat", "[0, 1]", [
            "unrelated sentence", "unrelated sentence", "orchid orchid habitat",
        ], 2)
        candidate = trace["sentences"][2]
        self.assertEqual(trace["selections"]["summary_return"], [0, 1])
        self.assertEqual(candidate["rank"], 1)
        self.assertEqual(candidate["reason"]["summary_return"], "rejected_limit_reached_by_anchor")

    def test_no_overlap_preserves_selector_zero_score_index_ties(self) -> None:
        trace = self.trace("missing", "", ["alpha", "beta"], 2)
        self.assertEqual(trace["selections"]["source_only"], [0, 1])
        self.assertTrue(all(row["score"] == 0.0 for row in trace["sentences"]))
        self.assertTrue(all(
            contribution["contribution"] == 0.0
            for row in trace["sentences"]
            for contribution in row["contributions"]
        ))

    def test_empty_document_and_json_serialization(self) -> None:
        trace = self.trace("alpha", "[0]", [], 3)
        self.assertEqual(trace["selections"], {
            "summary_only": [], "summary_return": [], "source_only": [],
        })
        self.assertEqual(trace["anchors"][0]["reason"], "rejected_out_of_range")

    def test_anchor_position_and_bm25_fill_are_1_based(self) -> None:
        trace = self.trace("orchid habitat", "[1]", [
            "orchid habitat forest", "unrelated sentence", "orchid habitat",
        ])
        rows = {row["index"]: row for row in trace["sentences"]}
        self.assertEqual(trace["selections"]["summary_return"], [1, 2, 0])
        self.assertEqual(rows[1]["anchor_position"], 1)
        self.assertEqual(rows[1]["reason"]["summary_return"], "selected_anchor_priority")
        self.assertEqual(rows[2]["reason"]["summary_return"], "selected_bm25_fill")

    def test_term_contributions_include_df_idf_tf_and_normalization(self) -> None:
        trace = self.trace("ALPHA alpha 42", "", ["alpha 42", "alpha", "42"])
        self.assertEqual(trace["query"]["ascii_tokens"], ["42", "alpha"])
        self.assertEqual(trace["query"]["duplicate_query_tokens_ignored"], 1)
        terms = {item["term"]: item for item in trace["sentences"][0]["contributions"]}
        self.assertEqual(terms["alpha"]["term_frequency"], 1)
        self.assertEqual(terms["42"]["term_frequency"], 1)
        self.assertGreater(terms["alpha"]["idf"], 0.0)
        self.assertIsInstance(trace["sentences"][0]["length_normalization"], float)


if __name__ == "__main__":
    unittest.main()
