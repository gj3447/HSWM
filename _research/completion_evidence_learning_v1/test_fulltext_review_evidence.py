from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from fulltext_review_evidence import (
    ABSTRACT_ONLY_INSUFFICIENT,
    BYTE_HASH_MISMATCH,
    FULLTEXT_FOUND_CONDITIONAL,
    INPUT_ABSTRACT_MISMATCH,
    LOCATOR_MISSING,
    NOT_HYDRATED,
    OVERGENERALIZED_REJECTED,
    review_fulltext,
    verify_hydrated_sources,
)


class FulltextReviewEvidenceTests(unittest.TestCase):
    def _lock(self, root: Path, **changes: object) -> Path:
        (root / "sources").mkdir()
        artifact = root / "sources" / "fixture.xml"
        artifact.write_text(
            '<root><p id="P6">public benign fixture</p><fig id="F1">figure anchor</fig></root>',
            encoding="utf-8",
        )
        source_bytes = artifact.read_bytes()
        case = {
            "case_id": "scifact-452-fixture",
            "existing_number": 452,
            "input_abstract_sha256": "a" * 64,
            "evidence_level": "full-text",
            "artifact": "sources/fixture.xml",
            "source": {"sha256": hashlib.sha256(source_bytes).hexdigest()},
            "locator": {
                "kind": "figure",
                "value": "Figure 1c (XML P6, F1)",
                "figure": "Figure 1c",
                "source_elements": ["P6", "F1"],
            },
            "locator_verification": {
                "kind": "xml-elements",
                "visible": {"figure": "Figure 1c", "source_elements": ["P6", "F1"]},
                "elements": [
                    {"id": "P6", "normalized_sha256": hashlib.sha256(b"public benign fixture").hexdigest()},
                    {"id": "F1", "normalized_sha256": hashlib.sha256(b"figure anchor").hexdigest()},
                ],
            },
            "disposition": {
                "status": FULLTEXT_FOUND_CONDITIONAL,
                "condition": "bounded condition",
                "not_established": "not universal",
                "automatic_verdict": "PROHIBITED",
            },
        }
        case.update(changes)
        lock = root / "lock.json"
        lock.write_text(
            json.dumps({"schema": "fulltext-review-sources/v1", "cases": [case]}), encoding="utf-8"
        )
        return lock

    def test_hydrated_source_is_conditional_and_opaque(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root)
            result = review_fulltext("scifact-452-fixture", "a" * 64, lock, root)
            self.assertEqual(result["status"], FULLTEXT_FOUND_CONDITIONAL)
            self.assertNotIn("raw_text", result)
            self.assertNotIn("REFUTED", result.values())

    def test_abstract_digest_must_match_case(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root)
            self.assertEqual(
                review_fulltext("scifact-452-fixture", "b" * 64, lock, root)["status"],
                INPUT_ABSTRACT_MISMATCH,
            )

    def test_missing_or_changed_bytes_fail_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root)
            artifact = root / "sources" / "fixture.xml"
            artifact.unlink()
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], NOT_HYDRATED
            )
            artifact.write_bytes(b"different public version")
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], BYTE_HASH_MISMATCH
            )

    def test_abstract_only_missing_locator_and_overgeneralization_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root, evidence_level="abstract-only")
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"],
                ABSTRACT_ONLY_INSUFFICIENT,
            )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root, locator={"kind": "figure"})
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], LOCATOR_MISSING
            )

    def test_visible_locator_mutation_is_rejected_even_when_bytes_match(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(
                root,
                locator={
                    "kind": "figure",
                    "value": "Figure 1c (XML P6, F1) [mutated]",
                    "figure": "Figure 1c",
                    "source_elements": ["P6", "F1"],
                },
            )
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], LOCATOR_MISSING
            )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(
                root,
                locator_verification={
                    "kind": "xml-elements",
                    "elements": [{"id": "missing", "normalized_sha256": "0" * 64}],
                },
            )
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], LOCATOR_MISSING
            )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root, disposition={"automatic_verdict": "ALLOWED"})
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], OVERGENERALIZED_REJECTED
            )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            lock = self._lock(root, disposition={"status": "REFUTED", "automatic_verdict": "PROHIBITED"})
            self.assertEqual(
                verify_hydrated_sources(lock, root)["scifact-452-fixture"]["status"], OVERGENERALIZED_REJECTED
            )


if __name__ == "__main__":
    unittest.main()
