import unittest

from compare_sentence_retrieval import best_sentences, paired_recovery, tie_upper_bound


class RetrievalTests(unittest.TestCase):
    def test_document_norm_uses_nonquery_words_and_query_oov_does_not_change_rank(self):
        docs = ["alpha beta gamma delta", "alpha"]
        self.assertEqual(best_sentences("alpha outsider", docs, 1, set()), [1])
        self.assertEqual(best_sentences("alpha", docs, 1, set()), [1])

    def test_tied_sentences_use_the_declared_order(self):
        self.assertEqual(best_sentences("absent", ["first line", "second line"], 1, set()), [0])
        self.assertEqual(best_sentences("target", ["target", "target"], 0, set()), [])

    def test_tie_upper_bound_respects_budget_and_strictly_higher_scores(self):
        self.assertTrue(tie_upper_bound([1.0, 0.5, 0.5], 2, [[0, 2]]))
        self.assertFalse(tie_upper_bound([1.0, 0.5, 0.5], 2, [[1, 2]]))
        self.assertFalse(tie_upper_bound([1.0], 0, [[0]]))

    def test_complete_means_every_index_in_one_alternative_and_keeps_zero_budget(self):
        gold = {"a": {"rationales": [[0, 1], [2, 3]]}, "b": {"rationales": [[1]]}}
        choices = {"a": {"hswm": [2, 3], "tfidf": [0, 3]}, "b": {"hswm": [], "tfidf": []}}
        result = paired_recovery(["a", "b"], choices, gold)
        self.assertEqual((result["hswmOnly"], result["bothMiss"], result["zeroBudget"]), (1, 1, 1))
