from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from review_loop_engine import run_loop, verify_state


class Tests(unittest.TestCase):
    def test_complete_and_results_prior(self):
        with tempfile.TemporaryDirectory() as raw:
            p = Path(raw) / "state.json"
            calls = []

            def perform(stage, uid, prior):
                calls.append((stage, dict(prior["results"])))
                return {"ok": True, "stage": stage}

            self.assertEqual(run_loop(p, "id", ["a"], perform)["status"], "VERIFIED")
            self.assertEqual([x[0] for x in calls], ["BASELINE", "RESOLVE", "CONTROL"])
            self.assertEqual(calls[1][1]["BASELINE"]["stage"], "BASELINE")
            self.assertEqual(len(run_loop(p, "id", ["a"], perform)["events"]), 3)

    def test_block_resume_and_same_block_is_quiet(self):
        with tempfile.TemporaryDirectory() as raw:
            p = Path(raw) / "state.json"
            blocked = {"a": True}
            calls = []

            def ready(stage, uid):
                return "MISSING" if uid == "a" and blocked["a"] else None

            def perform(stage, uid, prior):
                calls.append((stage, uid))
                return {"ok": True}

            first = run_loop(p, "id", ["a", "b"], perform, ready=ready)
            self.assertEqual(first["cases"]["a"]["status"], "BLOCKED")
            self.assertEqual(first["cases"]["b"]["status"], "VERIFIED")
            self.assertEqual(
                len(run_loop(p, "id", ["a", "b"], perform, ready=ready)["events"]), len(first["events"])
            )
            blocked["a"] = False
            self.assertEqual(run_loop(p, "id", ["a", "b"], perform, ready=ready)["status"], "VERIFIED")
            self.assertEqual(sum(uid == "b" for _, uid in calls), 3)

    def test_pause_budget_failure_and_tamper(self):
        with tempfile.TemporaryDirectory() as raw:
            p = Path(raw) / "state.json"
            pause = run_loop(p, "id", ["a"], lambda s, u, p: {"ok": True}, step_limit=1)
            self.assertEqual(pause["status"], "PAUSED_STEP_LIMIT")
            self.assertEqual(run_loop(p, "id", ["a"], lambda s, u, p: {"ok": True})["status"], "VERIFIED")
            q = Path(raw) / "failed.json"
            failed = run_loop(q, "fail", ["a"], lambda s, u, p: {"ok": False, "why": "x"})
            self.assertEqual(failed["cases"]["a"]["status"], "FAILED")
            state = json.loads(q.read_text())
            state["events"][0]["kind"] = "SUCCEEDED"
            q.write_text(json.dumps(state))
            with self.assertRaisesRegex(ValueError, "event chain mismatch"):
                verify_state(q, "fail", ["a"])

    def test_interruption_persists_previous_transition(self):
        with tempfile.TemporaryDirectory() as raw:
            path = Path(raw) / "state.json"

            def interrupt(stage, uid, prior):
                if stage == "RESOLVE":
                    raise InterruptedError("power cut before read finished")
                return {"ok": True}

            with self.assertRaises(InterruptedError):
                run_loop(path, "rev", ["a"], interrupt)
            self.assertEqual(verify_state(path, "rev", ["a"])["used_budget"], 1)
            calls = []

            def complete(stage, uid, prior):
                calls.append(stage)
                return {"ok": True}

            state = run_loop(path, "rev", ["a"], complete)
            self.assertEqual((calls, state["status"]), (["RESOLVE", "CONTROL"], "VERIFIED"))

    def test_actual_budget_exhaustion_and_terminal_failure(self):
        with tempfile.TemporaryDirectory() as raw:
            p = Path(raw) / "capped.json"
            ok = lambda stage, uid, prior: {"ok": True}
            result = run_loop(p, "a", ["x"], ok, total_budget=2)
            self.assertEqual(result["status"], "BUDGET_EXHAUSTED")
            self.assertEqual(run_loop(p, "a", ["x"], ok, total_budget=2), result)
            failed = run_loop(
                Path(raw) / "failed.json", "b", ["x"], lambda *args: {"ok": False}, total_budget=1
            )
            self.assertEqual(failed["status"], "FAILED")


if __name__ == "__main__":
    unittest.main()
