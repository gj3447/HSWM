import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from routing_cost_windows import segment_groups


HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("segment_fixture", HERE / "routing-cost-segment-transport.py")
SEGMENT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SEGMENT)


def dump(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


def stamp(value):
    return f"2026-11-21T00:00:{value:02d}Z"


def paired_records(start):
    result = []
    for path, begin in (("/tokenize", start), ("/v1/chat/completions", start + 2)):
        result.append({"method": "POST", "path": path, "statusCode": 200, "error": None,
                       "created": {"utc": stamp(begin), "monotonicMs": begin * 1000},
                       "complete": {"utc": stamp(begin + 1), "monotonicMs": (begin + 1) * 1000}})
    return result


class TransportTests(unittest.TestCase):
    def setUp(self):
        self.scratch = TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.plan_path = self.root / "plan.json"
        self.plan = {"contract": "hswm-live-routing-cost/v1",
                     "cases": [{"id": "case-a", "panel": "primary", "question": "Short claim"}]}
        dump(self.plan_path, self.plan)

    def segment_fixture(self, stem, index):
        root = self.root / stem
        child = root / "live-cost"
        for arm in SEGMENT.ARMS:
            (child / arm / "rows").mkdir(parents=True)
            (child / arm / "wire").mkdir()
        item = SEGMENT.frozen_schedule(self.plan["cases"])[index]
        wire = child / item["arm"] / "wire"
        response = {"usage": {"prompt_tokens": 2,"completion_tokens": 1,"total_tokens": 3}}
        dump(wire / "1-request.json", {"model": "local-fixture"})
        dump(wire / "1-response.body", response)
        dump(wire / "1-response.json", {"label": item["label"], "response": response})
        dump(root / "run-transport-clock.json",
             {"contract": "hswm-routing-cost-transport-clock/v1", "records": paired_records(2 + index * 5)})
        return root

    def test_adjacent_segments_bind_the_original_plan_and_prior_digest(self):
        first, second = self.segment_fixture("first", 0), self.segment_fixture("second", 1)
        prior, output = self.root / "first.json", self.root / "second.json"
        previous = SEGMENT.segment(first, 0, prior, None, self.plan_path, None, None)
        self.assertEqual(previous["next_operation_start"], 1)
        result = SEGMENT.segment(second, 1, output, prior, self.plan_path, None, None)
        self.assertEqual(result["next_operation_start"], 2)
        self.assertEqual(result["prior_segment_sha256"], SEGMENT.digest(prior))
        self.assertEqual(result["operations"][0]["arm"], "fixed_router")
        for mutation, message in [
            ({"root_plan_sha256": "0" * 64}, "different frozen plan"),
            ({"next_operation_start": 0}, "not adjacent"),
            ({"operations": [{**previous["operations"][0], "label": "changed"}]}, "frozen operation sequence"),
        ]:
            dump(prior, {**previous, **mutation})
            with self.assertRaisesRegex(ValueError, message):
                SEGMENT.segment(second, 1, self.root / "rejected.json", prior, self.plan_path, None, None)
            self.assertFalse((self.root / "rejected.json").exists())

    def test_bound_clock_reports_only_new_wires_even_when_earlier_bodies_match(self):
        root = self.segment_fixture("bound", 0)
        child = root / "live-cost" / "always_reasoned"
        wire = child / "wire"
        example = SEGMENT.read(wire / "1-response.json")
        request = SEGMENT.read(wire / "1-request.json")
        dump(wire / "2-request.json", request)
        dump(wire / "2-response.json", example)
        dump(wire / "2-response.body", example["response"])
        request_bytes = (wire / "1-request.json").read_bytes()
        for number in (1, 2):
            (wire / f"{number}-request.body").write_bytes(request_bytes)
        dump(child / "rows" / f"{example['label']}.json",
             {"caseId": "case-a", "operator": "reasoned", "label": example["label"], "wireIds": [1, 2]})
        body = SEGMENT.digest(wire / "2-request.body")
        records = paired_records(4)
        for entry in records:
            entry.update(bodySha256=body, wire={"arm": "always_reasoned", "number": 2,
                         "label": example["label"], "requestSha256": body})
        clock = root / "run-transport-clock.json"
        dump(clock, {"contract": "hswm-routing-cost-transport-clock/v2", "records": records})
        result = SEGMENT.segment(root, 0, self.root / "bound.json", None, self.plan_path, None, None)
        self.assertEqual(result["operations"][0]["wire_ids"], [2])
        self.assertEqual(result["operations"][0]["transport_coverage"], "OBSERVED_COMPLETIONS_ONLY")
        self.assertEqual(result["next_operation_start"], 1)
        records[1]["bodySha256"] = "0" * 64
        dump(clock, {"contract": "hswm-routing-cost-transport-clock/v2", "records": records})
        with self.assertRaisesRegex(ValueError, "differs from the exact sent"):
            SEGMENT.segment(root, 0, self.root / "refused.json", None, self.plan_path, None, None)
        self.assertFalse((self.root / "refused.json").exists())

    def test_completed_request_times_are_required_and_disjoint(self):
        records = paired_records(2)
        records[1]["complete"] = None
        with self.assertRaisesRegex(ValueError, "missing or invalid monotonic"):
            SEGMENT.transport_requests(records)
        records = paired_records(2) + paired_records(3)
        with self.assertRaisesRegex(ValueError, "overlapping or unordered"):
            SEGMENT.transport_requests(records)


class WindowTests(unittest.TestCase):
    def setUp(self):
        self.scratch = TemporaryDirectory()
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.segment = self.root / "segment.json"
        self.epoch = 1795219200
        started = self.epoch + 1
        finished = self.epoch + 8
        dump(self.root / "stage-clock.json", {"stages": [{"name": "run", "started_unix_ns": started * 10**9,
                                                         "finished_unix_ns": finished * 10**9}]})
        self.trace = {"schema": "hswm-routing-cost-segment-transport/v1", "artifact_root": str(self.root),
                      "operations": [{"panel": "primary", "arm": "fixed_router",
                                      "transport": {"absolute_start_utc": stamp(2), "absolute_end_utc": stamp(3)}}]}
        dump(self.segment, self.trace)

    def test_both_timestamp_representations_are_equivalent(self):
        corrected = segment_groups(self.root, self.segment)
        self.trace["operations"][0]["transport"] = {"absolute_start": {"utc": stamp(2)}, "absolute_end": {"utc": stamp(3)}}
        dump(self.segment, self.trace)
        self.assertEqual(segment_groups(self.root, self.segment), corrected)
        self.assertEqual(corrected["primary.fixed_router"], [(self.epoch + 2, self.epoch + 3)])

    def test_refuses_overlap_conflicting_clock_and_cross_artifact_use(self):
        clock = self.trace["operations"][0]["transport"]
        clock["absolute_start"] = {"utc": stamp(4)}
        dump(self.segment, self.trace)
        with self.assertRaisesRegex(ValueError, "conflicting start"):
            segment_groups(self.root, self.segment)
        del clock["absolute_start"]
        self.trace["operations"].append(self.trace["operations"][0])
        dump(self.segment, self.trace)
        with self.assertRaisesRegex(ValueError, "overlap"):
            segment_groups(self.root, self.segment)
        with self.assertRaisesRegex(ValueError, "different artifact"):
            segment_groups(self.root / "other", self.segment)

    def test_counter_tool_uses_the_same_client_windows(self):
        probe = self.root / "probe.json"
        digest = "a" * 64
        dump(probe, {"device_counter_status": 0, "gpu_identity_digest": digest})
        samples = [{"gpu_identity_digest": digest}]
        for second in range(11):
            samples.append({"client_utc_ns": (self.epoch + second) * 10**9,
                            "client_mono_ns": second * 10**9, "millijoules": second * 10000})
        (self.root / "nvml-counter-series.jsonl").write_text(
            "\n".join(json.dumps(row) for row in samples) + "\n", encoding="utf-8")
        output = subprocess.check_output([sys.executable, str(HERE / "routing-cost-counter-windows.py"),
                                          str(probe), str(self.root), str(self.segment)])
        groups = json.loads(output)["groups"]
        self.assertEqual(groups["primary.fixed_router"]["interpolated_j"], 10)
        self.assertEqual(groups["batch"]["interpolated_j"], 70)


if __name__ == "__main__":
    unittest.main()
