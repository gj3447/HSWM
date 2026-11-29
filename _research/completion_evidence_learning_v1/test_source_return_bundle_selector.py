"""Pure regression tests for typed historical source bundle selection."""

from __future__ import annotations

import unittest

from source_return_bundle_selector import choose_bundle


SHA = "a" * 64


class SourceReturnBundleSelectorTests(unittest.TestCase):
    def choose(self, certificate: dict | None, *, lexical: list[int] | None = None,
               anchors: list[int] | None = None, count: int = 8) -> dict:
        return choose_bundle(SHA, count, lexical if lexical is not None else [5, 2, 0],
                             anchors if anchors is not None else [4], certificate)

    def assert_fallback(self, certificate: dict | None, reason: str, **kwargs) -> None:
        result = self.choose(certificate, **kwargs)
        self.assertEqual(result["selected"], kwargs.get("lexical", [5, 2, 0]))
        self.assertEqual(result["reason"], reason)
        self.assertFalse(result["accepted"])
        self.assertEqual(result["certificate_indices"], [])
        self.assertEqual(result["support_status"], "UNCONFIRMED_SEARCH_CANDIDATE")

    def test_accepts_full_typed_certificate_before_lexical_fill(self) -> None:
        result = self.choose({"sourceSha256": SHA, "indices": [4, 3]})
        self.assertEqual(result["pool"], [0, 1, 2, 3, 4, 5, 6])
        self.assertEqual(result["selected"], [4, 3, 5])
        self.assertTrue(result["accepted"])
        self.assertEqual(result["certificate_indices"], [4, 3])
        self.assertEqual(result["support_status"], "HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED")

    def test_index_zero_and_regression_changing_certificate_are_preserved(self) -> None:
        baseline = self.choose({"sourceSha256": SHA, "indices": [5]})
        changed = self.choose({"sourceSha256": SHA, "indices": [0]})
        self.assertEqual(baseline["selected"], [5, 2, 0])
        self.assertEqual(changed["selected"], [0, 5, 2])
        self.assertNotEqual(baseline["selected"], changed["selected"])

    def test_absent_certificate_is_unconfirmed_lexical_fallback(self) -> None:
        self.assert_fallback(None, "CERTIFICATE_ABSENT")

    def test_certificate_validation_failures_have_distinct_reasons(self) -> None:
        cases = [
            ({"sourceSha256": "b" * 64, "indices": [4]}, "CERTIFICATE_SOURCE_SHA_MISMATCH"),
            ({"sourceSha256": SHA, "indices": []}, "CERTIFICATE_INDICES_EMPTY"),
            ({"sourceSha256": SHA, "indices": [4, 3, 2, 1]}, "CERTIFICATE_INDICES_OVER_LIMIT"),
            ({"sourceSha256": SHA, "indices": [4, 4]}, "CERTIFICATE_INDICES_DUPLICATE"),
            ({"sourceSha256": SHA, "indices": [8]}, "CERTIFICATE_INDEX_OUT_OF_RANGE"),
            ({"sourceSha256": SHA, "indices": [7]}, "CERTIFICATE_OUTSIDE_CANDIDATE_POOL"),
            ({"sourceSha256": SHA, "indices": [True]}, "CERTIFICATE_INDEX_OUT_OF_RANGE"),
            ({"sourceSha256": SHA, "indices": "4"}, "CERTIFICATE_INDICES_NOT_LIST"),
            ({"sourceSha256": SHA, "indices": [4], "gold": [4]}, "CERTIFICATE_KEYS_INVALID"),
        ]
        for certificate, reason in cases:
            with self.subTest(reason=reason):
                self.assert_fallback(certificate, reason)

    def test_pool_uses_only_lexical_and_explicit_strict_anchor_neighbors(self) -> None:
        result = self.choose(None, lexical=[7, 0, 3], anchors=[0, 6], count=8)
        self.assertEqual(result["pool"], list(range(8)))
        self.assertEqual(result["selected"], [7, 0, 3])

    def test_invalid_frozen_inputs_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            choose_bundle("not-a-digest", 3, [0, 1, 2], [], None)
        with self.assertRaises(ValueError):
            choose_bundle(SHA, 3, [0, 0, 1], [], None)
        with self.assertRaises(ValueError):
            choose_bundle(SHA, 3, [0, 1], [], None)
        with self.assertRaises(ValueError):
            choose_bundle(SHA, 3, [0, 1, 2], [True], None)

    def test_function_has_no_gold_result_or_sentence_inputs(self) -> None:
        with self.assertRaises(TypeError):
            choose_bundle(SHA, 3, [0, 1, 2], [], None, gold=[0])
        with self.assertRaises(TypeError):
            choose_bundle(SHA, 3, [0, 1, 2], [], None, outcome=True)


if __name__ == "__main__":
    unittest.main()
