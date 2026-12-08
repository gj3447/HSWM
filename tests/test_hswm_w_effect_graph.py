"""Check scientific content against the archived receipts. SHACL checks the graph structure."""
import hashlib
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GRAPH = ROOT / "ontology/development/HSWM_W_EFFECT_2026-12-08.v1.json"


class WEffectEvidenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundle = json.loads(GRAPH.read_bytes())
        cls.nodes = {node["uid"]: node["properties"] for node in cls.bundle["nodes"]}
        cls.edges = {(r["from_uid"], r["type"]): r["to_uid"] for r in cls.bundle["relations"]
                     if r["type"] in ("IN_STUDY", "HAS_SOURCE", "USES_STATE", "HAS_TREATMENT", "HAS_CONTROL")}

    def test_all_bound_sources_match(self):
        for binding in self.bundle["artifact_bindings"]:
            self.assertEqual(hashlib.sha256((ROOT / binding["path"]).read_bytes()).hexdigest(), binding["sha256"])

    def test_all_ten_arms_use_the_measured_state_and_score(self):
        observed = set()
        for uid, arm in self.nodes.items():
            if arm["standard_graph_role"] != "W_EFFECT_ARM":
                continue
            study_uid = self.edges[uid, "IN_STUDY"]
            study = self.nodes[study_uid]["study_id"]
            receipt = self.nodes[self.edges[study_uid, "HAS_SOURCE"]]
            raw = (ROOT / receipt["source_path"]).read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), receipt["source_sha256"])
            source = json.loads(raw)
            state = self.nodes[self.edges[uid, "USES_STATE"]]
            if study == "tools":
                old = source["observations"]
                correct, total = old["scores"][arm["source_arm"]], old["casesPerCondition"]
                learned = arm["source_arm"] in ("learned", "restored")
                digest = old["afterPolicyContent" if learned else "beforePolicyContent"]["sha256"]
                revision = str(old["policyRevision"] if learned else 0)
            else:
                actual = source["arms"][arm["source_arm"]]
                checked = next(r for r in source["verified_checker"]["table"] if r["arm"] == arm["source_arm"])
                correct, total = checked["correct"], checked["total"]
                digest = actual["policy_set_sha256"]
                revision = ", ".join(f"{k}={v}" for k, v in actual["revisions"].items())
            with self.subTest(study=study, arm=arm["arm"]):
                self.assertEqual((arm["correct"], arm["total"]), (correct, total))
                self.assertEqual((state["policy_sha256"], state["revision"]), (digest, revision))
            observed.add((study, arm["arm"]))
        self.assertEqual(observed, {(s, a) for s in ("tools", "literature")
                                    for a in ("initial", "observations", "learned", "removed", "restored")})

    def test_contrasts_match_the_evidence_and_direction(self):
        expected = {"update-comparison": ("learned", "observations"), "restoration": ("restored", "removed")}
        compared = set()
        for uid, claim in self.nodes.items():
            if claim["standard_graph_role"] != "W_EFFECT_CONTRAST":
                continue
            study_uid = self.edges[uid, "IN_STUDY"]
            study = self.nodes[study_uid]["study_id"]
            treatment, control = (self.edges[uid, edge] for edge in ("HAS_TREATMENT", "HAS_CONTROL"))
            for arm in (treatment, control):
                self.assertEqual(self.edges[arm, "IN_STUDY"], study_uid)
            a, b = self.nodes[treatment], self.nodes[control]
            self.assertEqual((a["arm"], b["arm"]), expected[claim["comparison"]])
            self.assertEqual(a["total"], b["total"])
            self.assertEqual((a["correct"] - b["correct"], claim["finding"]),
                             (4, "BOUNDED_GAIN") if study == "tools" else (0, "NO_OBSERVED_GAIN"))
            compared.add((study, claim["comparison"]))
        self.assertEqual(compared, {(s, c) for s in ("tools", "literature") for c in expected})


if __name__ == "__main__":
    unittest.main()
