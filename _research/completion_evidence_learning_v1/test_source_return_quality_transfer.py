"""Negative tests for the fixed quality-v2 transfer loader."""

from __future__ import annotations

from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

from source_return_quality_transfer import EXPOSED_REPAIR_CASE_IDS, _eligible_cases, _validate_row


def _case(case_id: str, split: str, serial: int) -> dict[str, object]:
    return {
        "id": case_id,
        "split": split,
        "group": f"group-{serial}",
        "documentId": serial,
        "claimId": serial,
        "question": f"question-{serial}",
        "sentences": [f"sentence-{serial}"],
        "expected": {"relation": "SUPPORTED"},
        "rationales": [[0]],
    }


def _plan() -> dict[str, object]:
    exposed = [_case(case_id, "test", index) for index, case_id in enumerate(sorted(EXPOSED_REPAIR_CASE_IDS), 1)]
    kept = [_case(f"transfer-{index}", "test", index + 100) for index in range(18)]
    dev = [_case(f"dev-{index}", "dev", index + 200) for index in range(12)]
    regression = [_case(f"regression-{index}", "regression", index + 300) for index in range(8)]
    return {"contract": "hswm-short-judgment/v2", "cases": [*exposed, *kept, *dev, *regression]}


class QualityTransferEligibilityTests(unittest.TestCase):
    def test_keeps_exactly_eighteen_previously_completed_test_cases(self) -> None:
        kept = _eligible_cases(_plan())
        self.assertEqual(len(kept), 18)
        self.assertEqual({case["id"] for case in kept}, {f"transfer-{index}" for index in range(18)})

    def test_exposed_group_document_and_claim_overlap_is_rejected(self) -> None:
        for field in ("group", "documentId", "claimId"):
            plan = _plan()
            plan["cases"][12][field] = plan["cases"][0][field]
            with self.assertRaisesRegex(ValueError, "overlaps exposed repair cohort"):
                _eligible_cases(plan)

    def test_unexpected_contract_or_cohort_size_is_rejected(self) -> None:
        plan = _plan()
        plan["contract"] = "other"
        with self.assertRaisesRegex(ValueError, "Unexpected quality contract"):
            _eligible_cases(plan)
        plan = _plan()
        plan["cases"].pop()
        with self.assertRaisesRegex(ValueError, "Unexpected quality cohort size"):
            _eligible_cases(plan)

    def test_missing_exposed_case_or_duplicate_transfer_identity_is_rejected(self) -> None:
        plan = _plan()
        plan["cases"] = [case for case in plan["cases"] if case["id"] != sorted(EXPOSED_REPAIR_CASE_IDS)[0]]
        plan["cases"].append(_case("replacement", "test", 999))
        with self.assertRaisesRegex(ValueError, "Missing exposed repair case"):
            _eligible_cases(plan)
        plan = _plan()
        plan["cases"][13]["group"] = plan["cases"][12]["group"]
        with self.assertRaisesRegex(ValueError, "repeats a group"):
            _eligible_cases(plan)

    def test_row_rejects_wrong_phase_or_analysis_shape_before_scoring(self) -> None:
        reference = _case("transfer-row", "test", 500)
        def trace(trace_hash: str) -> dict[str, object]:
            return {
                "assemblySha256": "c" * 64, "backendConfigurationSha256": "d" * 64,
                "canonicalWrite": False, "contract": "fixture", "executionId": "exec",
                "modelUsage": {}, "observedStatus": "AUDITED", "planSha256": "e" * 64,
                "prediction": "fixture", "requestContent": {"sha256": "f" * 64, "byteLength": 1},
                "responseContent": {"sha256": "1" * 64, "byteLength": 1}, "selectionSha256": "2" * 64,
                "traceContent": {"sha256": trace_hash, "byteLength": 1},
                "transport": {"request": {"sha256": "3" * 64, "byteLength": 1},
                              "response": {"sha256": "4" * 64, "byteLength": 1}},
                "uncertainty": "analysis",
            }
        row = {
            "label": "transfer-row-reasoned", "caseId": "transfer-row", "split": "test", "operator": "reasoned",
            "wireIds": [1, 2], "analysis": {"text": "analysis", "traceSha256": "a" * 64},
            "stages": [
                {"phase": "ANALYZE", "error": None, "result": {"execution": {"trace": trace("a" * 64)}}},
                {"phase": "CLASSIFY", "error": None, "result": {"execution": {"trace": trace("b" * 64)}}},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "rows").mkdir()
            path = root / "rows" / "transfer-row-reasoned.json"
            path.write_text(json.dumps(row), encoding="utf-8")
            trace = {"executionId": "exec", "traceContent": {"sha256": "a" * 64}}
            with patch("source_return_quality_transfer._validate_wire"), \
                 patch("source_return_quality_transfer._load_object", return_value={"executionId": "exec"}), \
                 patch("source_return_quality_transfer.read_analysis", return_value=(
                     reference["question"], reference["documentId"], reference["sentences"], "analysis", "c" * 64, 1,
                 )), \
                 patch("source_return_quality_transfer.second_stage", return_value=([], "b" * 64)):
                self.assertEqual(_validate_row(root, reference), row)
                row["stages"][1]["phase"] = "JUDGE"
                path.write_text(json.dumps(row), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "two-stage"):
                    _validate_row(root, reference)
                row["stages"][1]["phase"] = "CLASSIFY"
                row["analysis"] = {"text": "analysis"}
                path.write_text(json.dumps(row), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "analysis shape"):
                    _validate_row(root, reference)


if __name__ == "__main__":
    unittest.main()
