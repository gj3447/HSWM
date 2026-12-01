"""Synthetic RDF checks for refutation-alignment projection."""

from __future__ import annotations

from pathlib import Path
import unittest

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF

from refutation_alignment_graph import write_turtle


HERE = Path(__file__).resolve().parent
SHAPES = HERE / "refutation-alignment-shapes.ttl"
QUERY = HERE / "refutation-alignment-decisions.rq"
RA = Namespace("urn:hswm:refutation-alignment:v1:")
SHA = "a" * 64


def case(*, verified: bool, nli_status: str = "NOT_RUN", invalid_repeat: bool = False) -> dict:
    witness = {"status": "VERIFIED" if verified else "REVIEW", "reason": "SYNTHETIC", "family": "OPPOSED_DIRECTION", "indices": [0]}
    nli = {"status": nli_status, "calls": 0 if nli_status == "NOT_RUN" else 2, "passes": nli_status == "SCORED",
           "sourceIndices": [0], "controlIndices": [1]}
    if nli_status != "NOT_RUN":
        nli.update({"cited": {"contradiction": .9, "truncated": False}, "control": {"contradiction": .2, "truncated": False}, "margin": .7})
    seeds = [
        {"seed": 1, "verdict": "INVALID_OUTPUT" if invalid_repeat else "R", "indices": [], "traceSha256": None if invalid_repeat else "b" * 64},
        {"seed": 2, "verdict": "R", "indices": [0], "traceSha256": "c" * 64},
    ]
    return {
        "sourceSha256": SHA, "analysisTrace": "d" * 64, "judgeTrace": "e" * 64,
        "historicalVerdict": "REFUTED", "priorStatus": "REVIEW_REQUIRED", "referenceLabel": "REFUTED",
        "disposition": "VERIFIED_SOURCE_CONTRADICTION" if verified else "REVIEW_RELATION_OR_SCOPE",
        "automatic": verified, "witness": witness, "gapFlag": False,
        "validatorReadIndices": [0], "reopenedOutsideTop3": [], "nli": nli,
        "repeat": {"available": not invalid_repeat, "agreeVerdict": not invalid_repeat, "passes": not invalid_repeat,
                   "commonIndices": [0] if not invalid_repeat else [], "seeds": seeds},
    }


def not_targeted_case() -> dict:
    return {
        "sourceSha256": SHA, "analysisTrace": "d" * 64, "judgeTrace": "e" * 64,
        "historicalVerdict": "SUPPORTED", "priorStatus": "NOT_APPLICABLE", "gold": "SUPPORTED",
        "disposition": "NOT_A_REFUTATION", "automatic": False,
        "nli": {"status": "NOT_TARGETED", "calls": 0, "passes": False},
    }


class RefutationAlignmentGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cohorts = {
            "development": {"case-a": case(verified=True)},
            "transfer": {
                "case-b": not_targeted_case(),
                "case-c": case(verified=False, nli_status="SCORED", invalid_repeat=True),
            },
        }
        cls.turtle = write_turtle(cls.cohorts)
        cls.graph = Graph().parse(data=cls.turtle, format="turtle")
        cls.shapes = Graph().parse(SHAPES, format="turtle")

    def assert_conforms(self, graph):
        conforms, _results, report = validate(graph, shacl_graph=self.shapes)
        self.assertTrue(conforms, report)

    def assert_rejected(self, graph):
        conforms, results, _report = validate(graph, shacl_graph=self.shapes)
        self.assertFalse(conforms)
        self.assertTrue(any(results.subjects(RDF.type, Namespace("http://www.w3.org/ns/shacl#").ValidationResult)))

    def test_deterministic_projection_and_decision_query(self):
        self.assertEqual(self.turtle, write_turtle(self.cohorts))
        self.assert_conforms(self.graph)
        rows = list(self.graph.query(QUERY.read_text()))
        self.assertEqual([(str(row.scope), str(row.caseId), str(row.nliStatus)) for row in rows], [
            ("development", "case-a", "NOT_RUN"),
            ("transfer", "case-b", "NOT_TARGETED"),
            ("transfer", "case-c", "SCORED"),
        ])
        self.assertNotIn("source text", self.turtle)
        self.assertNotIn("token", self.turtle.lower())

    def test_nli_repeat_alone_cannot_be_promoted_to_verified(self):
        graph = Graph() + self.graph
        decision = next(item for item in graph.subjects(RDF.type, RA.DecisionAudit) if graph.value(item, RA.disposition) == Literal("NOT_A_REFUTATION"))
        graph.set((decision, RA.disposition, Literal("VERIFIED_SOURCE_CONTRADICTION")))
        graph.set((decision, RA.automatic, Literal(True)))
        self.assert_rejected(graph)

    def test_cross_case_index_and_invalid_output_trace_are_rejected(self):
        graph = Graph() + self.graph
        membership = next(graph.subjects(RDF.type, RA.IndexMembership))
        other = next(sentence for sentence in graph.subjects(RDF.type, RA.SentenceReference) if graph.value(sentence, RA.case) != graph.value(membership, RA.case))
        graph.set((membership, RA.sentence, other))
        invalid = next(vote for vote in graph.subjects(RDF.type, RA.RepeatVote) if graph.value(vote, RA.verdict) == Literal("INVALID_OUTPUT"))
        graph.set((invalid, RA.traceSha256, Literal("f" * 64)))
        self.assert_rejected(graph)

    def test_writer_rejects_unknown_or_nli_only_verified_case(self):
        unknown = case(verified=True)
        unknown["source_text"] = "must not project"
        with self.assertRaises(ValueError):
            write_turtle({"development": {"case-a": unknown}})
        nli_only = case(verified=False, nli_status="SCORED")
        nli_only["disposition"] = "VERIFIED_SOURCE_CONTRADICTION"
        nli_only["automatic"] = True
        with self.assertRaises(ValueError):
            write_turtle({"development": {"case-a": nli_only}})

    def test_writer_rejects_joint_candidate_without_all_required_signals(self):
        joint = case(verified=False, nli_status="SCORED", invalid_repeat=True)
        joint["disposition"] = "MODEL_AND_REPEAT_REVIEW_CANDIDATE"
        with self.assertRaises(ValueError):
            write_turtle({"development": {"case-a": joint}})

    def test_writer_rejects_repeated_review_without_repeat_agreement(self):
        repeated = case(verified=False, nli_status="NOT_RUN", invalid_repeat=True)
        repeated["disposition"] = "REPEATED_CITATION_REVIEW"
        with self.assertRaises(ValueError):
            write_turtle({"development": {"case-a": repeated}})


if __name__ == "__main__":
    unittest.main()
