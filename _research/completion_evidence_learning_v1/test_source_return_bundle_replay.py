"""Regression checks at the numbered-source entry point and the cohort scorer."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from source_return_bundle_replay import replay, strict_observation_indices, summarize
from source_return_bundle_selector import select_from_document


SOURCE = json.dumps({"documentId": 7, "sentences": [
    {"index": i, "text": text} for i, text in enumerate(
        ["red flower", "orchid", "pink petal", "flower", "orchid flower"]
    )
]}).encode()
SHA = hashlib.sha256(SOURCE).hexdigest()


class BundleEntryTests(unittest.TestCase):
    def test_anchors_are_obs_only_and_numbers_in_parentheses_are_ignored(self):
        self.assertEqual(strict_observation_indices("OBS: amount (2) [0, 2]; CLAIM: [3]; GAP: [4]", 5), [0, 2])
        self.assertEqual(strict_observation_indices("CLAIM: OBS: [0]", 5), [])
        self.assertEqual(strict_observation_indices("OBS: [4] CLAIM: [0]", 5), [4])

    def test_source_bytes_and_stale_anchor_guard(self):
        packet = {"sourceSha256": SHA, "indices": [2]}
        self.assertTrue(select_from_document(SOURCE, "flower", packet, packet)["accepted"])
        drift = select_from_document(SOURCE + b"\n", "flower", None, packet)
        self.assertEqual((drift["reason"], drift["selected"]), ("CERTIFICATE_SOURCE_SHA_MISMATCH", drift["lexical"]))
        stale = select_from_document(SOURCE, "flower", {**packet, "sourceSha256": "a"*64}, packet)
        self.assertFalse(stale["accepted"])
        self.assertEqual(stale["selected"], stale["lexical"])
        self.assertEqual(drift["suppliedDocumentIndices"], [])

    def test_multi_sentence_certificate_cannot_be_partially_accepted(self):
        packet = {"sourceSha256": SHA, "indices": [0, 1, 2, 3]}
        result = select_from_document(SOURCE, "flower", None, packet)
        self.assertEqual(result["reason"], "CERTIFICATE_INDICES_OVER_LIMIT")
        self.assertEqual(result["selected"], result["lexical"])
        self.assertEqual(result["suppliedDocumentIndices"], [0, 1, 2, 3])

    def test_structural_acceptance_can_still_displace_a_needed_sentence(self):
        from source_return_bundle_selector import choose_bundle
        from source_return_diagnosis import recovered
        result = choose_bundle(SHA, 5, [0, 1, 2], [], {"sourceSha256": SHA, "indices": [3]})
        self.assertTrue(result["accepted"])
        self.assertTrue(recovered([0, 1, 2], [[0, 1, 2]]))
        self.assertFalse(recovered(result["selected"], [[0, 1, 2]]))
        self.assertEqual(result["support_status"], "HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED")

    def test_ambiguous_source_order_rejected(self):
        for index in (1, True):
            doc = json.dumps({"sentences":[{"index":index,"text":"x"}]}).encode()
            with self.assertRaises(ValueError):
                select_from_document(doc, "x", None, None)

    def test_cli_applies_the_same_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/"source.json"
            path.write_bytes(SOURCE)
            output = subprocess.check_output([sys.executable, str(Path(__file__).with_name(
                "source_return_bundle_selector.py")), "--source",str(path),"--question","flower"])
        actual = json.loads(output)
        self.assertEqual(actual["selected"], actual["lexical"])
        self.assertEqual(actual["support_status"], "UNCONFIRMED_SEARCH_CANDIDATE")

    def test_no_information_is_not_a_success_or_failure(self):
        from source_return_diagnosis import recovered
        self.assertIsNone(recovered([2], []))
        self.assertFalse(recovered([0, 2], [[0, 1], [3]]))
        self.assertTrue(recovered([2, 3], [[0, 1], [3]]))


class HistoricalBundleRegression(unittest.TestCase):
    def test_replay_preserves_the_previously_recovered_reference_groups(self):
        local = Path(__file__).resolve().parents[2] / ".hswm-local"
        archive = local / "semantic-repair-v2-20261115"
        quality = local / "judgment-quality-v2"
        if not archive.is_dir() or not quality.is_dir():
            self.skipTest("Historical archives are not hydrated")
        for cohort, cases in replay(archive, quality).items():
            with self.subTest(cohort=cohort):
                score = summarize(cases)
                self.assertTrue(score["passed"])
                self.assertEqual(score["arms"]["selected"]["lossesVsLexical"], [])
                for case in cases.values():
                    self.assertLessEqual(len(case["selected"]), 3)
                    if case["accepted"]:
                        self.assertEqual(case["selected"][:len(case["certificate"])], case["certificate"])
                    else:
                        self.assertEqual(case["selected"], case["lexical"])


if __name__ == "__main__":
    unittest.main()
