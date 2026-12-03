import tempfile
import unittest
from pathlib import Path

from publication_snapshot import check, label_block, validate


class PublicationChecks(unittest.TestCase):
    def test_paired_projection_preserves_marginals(self):
        row = {
            "hswm": {"total": 10, "correct": 7},
            "openNLI": {"total": 10, "correct": 5},
            "pairedHswmVsOpen": {"bothCorrect": 4, "firstOnly": 3, "secondOnly": 1, "bothWrong": 2},
        }
        data = label_block(row, "openNLI", "pairedHswmVsOpen")
        self.assertEqual((data["n"], data["hswmCorrect"], data["otherCorrect"]), (10, 7, 5))
        bad = {
            "n": 243,
            "hswmCorrect": 2,
            "otherCorrect": 2,
            "both": 0,
            "hswmOnly": 1,
            "otherOnly": 1,
            "bothWrong": 241,
        }
        with self.assertRaisesRegex(ValueError, "marginals"):
            validate({"hswmVsOpen": {"all": bad}})

    def test_receipt_name_must_match_exact_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / ("0" * 64 + ".json")
            p.write_text("{}\n")
            with self.assertRaisesRegex(ValueError, "byte digest"):
                check(p)
