"""Check the workspace projection against the two independent source receipts."""
import hashlib
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
path = ROOT / "_research/w_recovery_causality_v1/bundle.py"
spec = importlib.util.spec_from_file_location("w_causal_bundle", path)
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)


class CausalProjectionTest(unittest.TestCase):
    def test_receipt_bytes_and_graph_regeneration(self):
        graph = json.loads((ROOT / model.BUNDLE).read_bytes())
        self.assertEqual(graph, model.project())
        for source in graph["artifact_bindings"]:
            self.assertEqual(hashlib.sha256((ROOT / source["path"]).read_bytes()).hexdigest(), source["sha256"])
        nodes = {n["uid"] for n in graph["nodes"]}
        self.assertEqual(len(nodes), len(graph["nodes"]))
        targets = nodes | {n["uid"] for n in graph["anchors"]}
        for edge in graph["relations"]:
            self.assertIn(edge["from_uid"], nodes)
            self.assertIn(edge["to_uid"], targets)

    def test_native_lineage_and_rescue(self):
        r = json.loads((ROOT / model.EVIDENCE / "native.json").read_bytes())
        observed = masked = r["initial_state"]
        for i, step in enumerate(r["updates"], 1):
            self.assertEqual((step["step"], step["observed_parent"], step["masked_parent"]), (i, observed, masked))
            self.assertNotEqual(step["observed_outcome"], step["masked_outcome"])
            observed, masked = step["observed_state"], step["masked_state"]
        self.assertEqual(len(r["updates"]), 18)
        self.assertEqual((observed, masked), (r["observed_state"], r["masked_state"]))
        self.assertEqual(len({c["case"] for c in r["choices"]}), 6)
        for c in r["choices"]:
            self.assertEqual(c["observed"], c["archived_choice"])
            self.assertEqual(c["rescued"], c["observed"])
        self.assertEqual(sum(c["observed"] != c["masked"] for c in r["choices"]), 4)
        self.assertEqual(r["canonical_writes"], 0)

    def test_factorial_paths_use_the_supported_choice_at_each_visited_vertex(self):
        receipt = json.loads((ROOT / model.PATH_RECEIPT).read_bytes())
        self.assertEqual(receipt["new_model_calls"], 0)
        self.assertEqual(receipt["canonical_writes"], 0)
        bits = {p["vertex"]: p["bit"] for p in receipt["policies"]}
        choices = {}
        for row in receipt["supports"]:
            pair = (row["initial"], row["learned"])
            self.assertEqual(choices.setdefault((row["case"], row["vertex"]), pair), pair)
        goals = {c["id"]: c["target"] for c in receipt["cases"]}
        self.assertEqual({(r["case"], r["mask"]) for r in receipt["paths"]},
                         {(k, m) for k in goals for m in range(32)})
        self.assertEqual(len(receipt["paths"]), 64)
        graph = model.project()
        learned = {(e["from_uid"], e["to_uid"]) for e in graph["relations"] if e["type"] == "LEARNED_AT"}
        for r in receipt["paths"]:
            route, picks = r["vertices"], r["choices"]
            self.assertEqual(route, ["entry", picks[0], picks[0] + "-leaf"])
            for site, pick in zip(route, picks, strict=True):
                selected = int(bool(r["mask"] & (1 << bits[site])))
                self.assertEqual(pick, choices[r["case"], site][selected])
                self.assertEqual(bool(selected), (model.BASE + f"multihop-path-{r['mask']}",
                                 model.BASE + "path-vertex-" + site) in learned)
            self.assertEqual(r["aligned"], picks.count(goals[r["case"]]))

    def test_paired_outcomes_and_failed_decision(self):
        r = json.loads((ROOT / model.EVIDENCE / "recovery.json").read_bytes())
        for key, values, count in [("case", r["rows"], 9), ("member", r["observation_pair"], 2)]:
            self.assertEqual(len({row[key] for row in values}), count)
            for name in {row[key] for row in values}:
                rows = [row for row in values if row[key] == name]
                self.assertEqual(len(rows), 4)
                self.assertEqual({row["arm"] for row in rows}, {"baseline", "select", "guard", "both"})
                self.assertEqual(len({row["view_sha256"] for row in rows}), 1)
        for c in r["contrasts"]:
            wins = {a: {row["case"] for row in r["rows"] if row["arm"] == a and row["correct"]}
                    for a in (c["treatment"], c["control"])}
            t, b = wins[c["treatment"]], wins[c["control"]]
            self.assertEqual((set(c["gained"]), set(c["lost"]), c["delta"]), (t-b, b-t, len(t)-len(b)))
        self.assertFalse(r["w_intervention"])
        self.assertFalse(r["passed"])
        self.assertEqual({k for k, v in r["gates"].items() if not v}, {"net_two", "abstain_three"})


if __name__ == "__main__":
    unittest.main()
