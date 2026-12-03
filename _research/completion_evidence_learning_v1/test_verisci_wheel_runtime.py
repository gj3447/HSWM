import base64
import csv
import hashlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from verisci_wheel_runtime import extract, local_path


def wheel_with_record(target, *, corrupt=False):
    members = {"tiny/__init__.py": b"flag = True\n", "tiny-1.data/purelib/relocated.py": b"n = 1\n"}
    record = "tiny-1.dist-info/RECORD"
    with zipfile.ZipFile(target, "w") as archive:
        manifest = io.StringIO()
        writer = csv.writer(manifest)
        for name, contents in members.items():
            fingerprint = base64.urlsafe_b64encode(hashlib.sha256(contents).digest()).decode().rstrip("=")
            writer.writerow([name, "sha256=" + fingerprint, len(contents)])
            archive.writestr(name, b"X" * len(contents) if corrupt else contents)
        writer.writerow([record, "", ""])
        archive.writestr(record, manifest.getvalue())


class WheelRuntimeTests(unittest.TestCase):
    def test_relocation_and_streamed_record_verification(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            wheel = root / "tiny-1-py3-none-any.whl"
            wheel_with_record(wheel)
            self.assertEqual(extract(wheel, root / "complete"), 3)
            self.assertEqual((root / "complete/relocated.py").read_bytes(), b"n = 1\n")
            wheel_with_record(wheel, corrupt=True)
            with self.assertRaisesRegex(ValueError, "RECORD hash mismatch"):
                extract(wheel, root / "corrupt")

    def test_traversal_is_rejected_before_writes(self):
        for path in ("../part", "/outside", "pkg/../../other", "pkg\\foo"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                local_path(path)
