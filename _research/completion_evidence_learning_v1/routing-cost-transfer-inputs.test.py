import os
from pathlib import Path
import runpy
import tempfile
import unittest


module = runpy.run_path(str(Path(__file__).with_name("routing-cost-transfer-inputs.py")))
native_store = module["native_store"]
regular = module["regular"]


class NativeStoreLayoutTests(unittest.TestCase):
    def test_link_names_are_portable_and_splitting_a_link_changes_the_layout(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            original, replica = root / "original", root / "replica"
            for path in (original, replica):
                path.mkdir(mode=0o700)
                anchor = path / "object"
                anchor.write_bytes(b"immutable")
                anchor.chmod(0o400)
                os.link(anchor, path / "slot")
            expected = native_store(original)
            self.assertEqual(native_store(replica), expected)
            self.assertEqual([item["hardlinkAnchor"] for item in expected["files"]], ["object", "object"])
            (replica / "slot").unlink()
            (replica / "slot").write_bytes(b"immutable")
            (replica / "slot").chmod(0o400)
            self.assertNotEqual(native_store(replica), expected)

    def test_refuses_symlinks_and_links_outside_the_frozen_store(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            store = root / "frozen"
            store.mkdir(mode=0o700)
            outside = root / "outside"
            outside.write_bytes(b"outside")
            outside.chmod(0o400)
            alias = store / "alias"
            alias.symlink_to(outside)
            with self.assertRaisesRegex(ValueError, "regular file"):
                regular(alias)
            alias.unlink()
            os.link(outside, alias)
            with self.assertRaisesRegex(ValueError, "extends outside"):
                native_store(store)


if __name__ == "__main__":
    unittest.main()
