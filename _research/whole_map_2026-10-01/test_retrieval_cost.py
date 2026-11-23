from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


spec = spec_from_file_location("retrieval_cost", Path(__file__).with_name("retrieval-cost.py"))
retrieval = module_from_spec(spec)
spec.loader.exec_module(retrieval)


class RetrievalCostTest(unittest.TestCase):
    def setUp(self):
        self.content = retrieval.digest(b"aliased bytes")
        self.other = retrieval.digest(b"other bytes")
        self.catalogue = {
            "source_revision": "a" * 40,
            "rows": [
                {"path": "z/original", "sha256": self.content, "classification": "source"},
                {"path": "root", "sha256": self.other, "classification": "index"},
                {"path": "a/deep/alias", "sha256": self.content, "classification": "copy"},
            ],
            "anchor_resolutions": [{"selected_path": "a/deep/alias"}],
        }
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "hierarchy"
        self.pin = retrieval.digest(retrieval.encode(self.catalogue))
        self.root, byte_count, node_count = retrieval.build_hierarchy(self.catalogue, self.directory, self.pin)
        self.assertEqual(byte_count, sum(item.stat().st_size for item in self.directory.iterdir()))
        self.assertEqual(node_count, len(list(self.directory.iterdir())))

    def test_restore_order_identity_and_metadata(self):
        hierarchy = retrieval.Hierarchy(self.directory, self.root, self.pin)
        original, independent, alias = self.catalogue["rows"]
        self.assertEqual(hierarchy.lookup(("content", self.content)), [original, alias])
        self.assertEqual(hierarchy.lookup(("path", "root")), [independent])
        self.assertEqual(hierarchy.lookup(("path", "a/deep/missing")), [])
        self.assertEqual(hierarchy.lookup(("content", self.content[:2] + "f" * 62)), [])
        metadata = hierarchy.load(hierarchy.root["metadata"])
        self.assertEqual(metadata | {"rows": hierarchy.lookup(("all", ""))}, self.catalogue)

    def test_reject_corrupted_shards_and_wrong_source_cut(self):
        with self.assertRaisesRegex(ValueError, "different source cut"):
            retrieval.Hierarchy(self.directory, self.root, "b" * 64)
        (self.directory / (self.root + ".json")).write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "differ from pinned digest"):
            retrieval.Hierarchy(self.directory, self.root, self.pin)

    def test_git_order_is_independent_of_catalogue_order(self):
        first, second, third = self.catalogue["rows"]
        flat = [[first, second, third]]
        git_order = [[third, second, first]]
        comparison = retrieval.answer_evidence(git_order, flat, flat)
        self.assertFalse(comparison["nativeGitOrderMatchesCatalogue"])
        with self.assertRaisesRegex(ValueError, "ordered result"):
            retrieval.answer_evidence(git_order, flat, git_order)
        with self.assertRaisesRegex(ValueError, "source identities"):
            retrieval.answer_evidence([[first, third]], flat, flat)


if __name__ == "__main__":
    unittest.main()
