from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parent))
from refutation_repeat_signals import repeat_signals


def write(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf8")


def obj(root: Path, value: object) -> dict[str, object]:
    raw = json.dumps(value).encode()
    digest = sha256(raw).hexdigest()
    path = root / "stores" / "frozen" / "objects" / digest
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return {"sha256": digest, "byteLength": len(raw)}


def seed(root: Path, number: int, uid: str, source: str, question: str, programs: object) -> None:
    child = root / f"seed-{number}"
    write(child / "plan.json", {"contract": "hswm-repeat-sampling/v1", "sampling": {"seed": number}, "root": str(child), "parentRoot": str(root), "programs": programs, "transport": "local", "presentation": "tail", "maxTokens": 3})
    write(child / "model.json", {"id": "model", "registration": {"data": [{"root": "local"}]}})
    evidence = {"role": "evidence", "contentUtf8": source, "contentSha256": sha256(source.encode()).hexdigest()}
    stages = []
    analysis = None
    for phase, wire in zip(["ANALYZE", "CLASSIFY"], [1, 2], strict=True):
        event = {"phase": "JUDGE" if phase == "CLASSIFY" else phase, "question": question}
        if phase == "CLASSIFY": event["analysis"] = analysis
        request = {"executionId": f"{number}-{wire}", "prompt": source, "assembly": {"payload": {"event": json.dumps(event), "frames": [{"roles": [evidence]}]}}}
        provider_request = {"model": "model", "seed": number, "messages": [{"role": "user", "content": source}]}
        response = {"model": "model", "choices": [{"message": {"content": json.dumps({"prediction": "REFUTED", "uncertainty": "EVIDENCE: 0"})}}]}
        trace = {"assemblySha256": "x", "backendConfigurationSha256": "x", "canonicalWrite": False, "contract": "x", "executionId": request["executionId"], "modelUsage": {}, "observedStatus": "AUDITED", "planSha256": "x", "prediction": "REFUTED", "requestContent": obj(child, request), "responseContent": obj(child, response), "selectionSha256": "x", "transport": {"request": obj(child, provider_request), "response": obj(child, response)}, "uncertainty": "OBS" if phase == "ANALYZE" else "EVIDENCE: 0"}
        trace["traceContent"] = obj(child, trace)
        if phase == "ANALYZE":
            analysis = {"text": "OBS", "traceSha256": trace["traceContent"]["sha256"]}
        stages.append({"phase": phase, "error": None, "result": {"execution": {"trace": trace}}})
        for side, item in [("request", provider_request), ("response", response)]:
            write(child / "wire" / f"{wire}-{side}.json", item if side == "request" else {"response": item})
            write(child / "wire" / f"{wire}-{side}.body", item)
        write(child / "wire" / f"{wire}-tokens.json", {})
    write(child / "rows" / f"{uid}-reasoned.json", {"label": f"{uid}-reasoned", "caseId": uid, "split": "test", "operator": "reasoned", "wireIds": [1, 2], "analysis": analysis, "stages": stages})


class RepeatSignalsTests(unittest.TestCase):
    def test_reads_two_pinned_seeds_and_rejects_program_drift(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw); parent = root / "quality"; write(parent / "summary.json", {"parent": True})
            uid, source, question, programs = "case", "source", "question", {"reasoned": "same"}
            seed(root, 20261105, uid, source, question, programs); seed(root, 20261106, uid, source, question, programs)
            write(root / "plan.json", {"contract": "hswm-repeat-sampling/v1", "seeds": [20261105, 20261106], "caseIds": [uid], "archivedParent": str(parent), "parentSummarySha256": sha256((parent / "summary.json").read_bytes()).hexdigest()})
            write(root / "summary.json", {"status": "VERIFIED_NATIVE_REPEAT_SAMPLING", "nativeWireVerified": True, "wMode": "FROZEN_AUDIT"})
            expected = {uid: {"sourceSha256": sha256(source.encode()).hexdigest(), "questionSha256": sha256(question.encode()).hexdigest()}}
            from unittest.mock import patch
            receipt = {"sourceSummarySha256": {".hswm-local/judgment-quality-v2/summary.json": sha256((parent / "summary.json").read_bytes()).hexdigest(), ".hswm-local/repeat-sampling-20261115/summary.json": sha256((root / "summary.json").read_bytes()).hexdigest()}}
            with patch("refutation_repeat_signals.load", side_effect=lambda path: receipt if path.name.startswith("834") else json.loads(path.read_text())):
                result = repeat_signals(root, expected)
            self.assertEqual([value["seed"] for value in result["signals"][uid]], [20261105, 20261106])
            self.assertEqual(result["signals"][uid][0]["indices"], [0])
            plan = json.loads((root / "seed-20261106/plan.json").read_text()); plan["programs"] = {"reasoned": "different"}; write(root / "seed-20261106/plan.json", plan)
            with patch("refutation_repeat_signals.load", side_effect=lambda path: receipt if path.name.startswith("834") else json.loads(path.read_text())):
                with self.assertRaisesRegex(ValueError, "conditions differ"): repeat_signals(root, expected)

    def test_rejects_expected_case_mismatch_without_scoring(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            write(root / "plan.json", {"contract": "hswm-repeat-sampling/v1", "seeds": [20261105, 20261106], "caseIds": ["case"], "archivedParent": str(root / "parent"), "parentSummarySha256": "0" * 64})
            write(root / "summary.json", {})
            with self.assertRaisesRegex(ValueError, "Repeat cohort mismatch"):
                repeat_signals(root, {"other": {"sourceSha256": "0" * 64, "questionSha256": "1" * 64}})


if __name__ == "__main__":
    unittest.main()
