"""Integration checks for review resolution through fulltext hydration."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from review_loop_engine import run_loop, verify_state
from review_resolution_loop import FULLTEXT, PACKET, TASKS, Study


class ReviewResolutionLoopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if not PACKET.is_file() or not FULLTEXT.is_dir():
            raise unittest.SkipTest("sealed packet or hydrated fulltext artifacts unavailable")

    def test_hydration_resume_matches_fresh_and_quiet_repeat(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            state = Path(raw) / "state.json"
            empty = Path(raw) / "empty"
            empty.mkdir()
            blocked = Study(PACKET, empty)
            first = run_loop(state, blocked.identity, list(TASKS), blocked.perform, ready=blocked.ready)
            self.assertEqual(sum(case["status"] == "VERIFIED" for case in first["cases"].values()), 5)
            self.assertEqual(sum(case["status"] == "BLOCKED" for case in first["cases"].values()), 2)
            events, budget = len(first["events"]), first["used_budget"]

            quiet = run_loop(state, blocked.identity, list(TASKS), blocked.perform, ready=blocked.ready)
            self.assertEqual((len(quiet["events"]), quiet["used_budget"]), (events, budget))

            hydrated = Study(PACKET, FULLTEXT)
            resumed = run_loop(state, hydrated.identity, list(TASKS), hydrated.perform, ready=hydrated.ready)
            self.assertEqual(resumed["status"], "VERIFIED")
            self.assertEqual(resumed["used_budget"], 21)
            self.assertEqual(verify_state(state, hydrated.identity, list(TASKS))["cases"], resumed["cases"])

            fresh = run_loop(
                Path(raw) / "fresh.json",
                hydrated.identity,
                list(TASKS),
                hydrated.perform,
                ready=hydrated.ready,
            )
            self.assertEqual(fresh["status"], "VERIFIED")
            self.assertEqual(fresh["cases"], resumed["cases"])

    def test_step_pause_and_identity_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            state = Path(raw) / "state.json"
            study = Study(PACKET, FULLTEXT)
            paused = run_loop(
                state, study.identity, list(TASKS), study.perform, ready=study.ready, step_limit=1
            )
            self.assertEqual(paused["status"], "PAUSED_STEP_LIMIT")
            with self.assertRaisesRegex(ValueError, "state input mismatch"):
                run_loop(state, study.identity + "-changed", list(TASKS), study.perform, ready=study.ready)


if __name__ == "__main__":
    unittest.main()
