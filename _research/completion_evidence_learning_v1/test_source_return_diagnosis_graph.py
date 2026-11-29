"""RDF, SHACL, and SPARQL regression checks for the diagnosis graph."""

from __future__ import annotations

from pathlib import Path
import sys
import unittest

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF, URIRef
from rdflib.namespace import XSD

from source_return_diagnosis import aggregate, replay
from source_return_diagnosis_graph import write_turtle


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARCHIVE = ROOT / ".hswm-local/semantic-repair-v2-20261115"
QUALITY_PLAN = ROOT / ".hswm-local/judgment-quality-v2/plan.json"
SHAPES = HERE / "source-return-diagnosis-shapes.ttl"
MISSES = HERE / "source-return-misses.rq"
SR = Namespace("urn:hswm:source-return-diagnosis:v1:")


class SourceReturnDiagnosisGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cases = replay(ARCHIVE, QUALITY_PLAN)
        cls.aggregate = aggregate(cls.cases)
        cls.turtle = write_turtle(cls.cases, cls.aggregate)
        cls.graph = Graph().parse(data=cls.turtle, format="turtle")
        cls.shapes = Graph().parse(SHAPES, format="turtle")

    def assert_conforms(self, graph: Graph) -> None:
        conforms, _results, report = validate(graph, shacl_graph=self.shapes)
        self.assertTrue(conforms, report)

    def assert_rejected(self, graph: Graph) -> str:
        conforms, results, report = validate(graph, shacl_graph=self.shapes)
        self.assertFalse(conforms)
        self.assertTrue(any(results.subjects(RDF.type, Namespace("http://www.w3.org/ns/shacl#").ValidationResult)))
        return str(report)

    def test_turtle_is_deterministic_and_contains_exposed_replay_only(self) -> None:
        self.assertEqual(self.turtle, write_turtle(self.cases, self.aggregate))
        self.assert_conforms(self.graph)
        sentences = set(self.graph.subjects(RDF.type, SR.Sentence))
        self.assertEqual(len(sentences), 91)
        self.assertNotIn("sourceUtf8", self.turtle)
        self.assertNotIn("queryToken", self.turtle)

    def test_misses_query_returns_both_predeclared_arms_and_anchor_displacement(self) -> None:
        rows = list(self.graph.query(MISSES.read_text()))
        observed = {
            (str(row.caseId), str(row.armName), int(row.missingGoldIndex), str(row.reason))
            for row in rows
        }
        self.assertIn((
            "scifact-443-10165258",
            "summary_return",
            6,
            "rejected_rank_exceeds_remaining_capacity",
        ), observed)
        self.assertIn((
            "scifact-443-10165258",
            "source_only",
            5,
            "rejected_rank_exceeds_limit",
        ), observed)
        self.assertEqual({str(row.armName) for row in rows}, {"source_only", "summary_return"})
        self.assertTrue(all(len(str(row.sourceSha256)) == 64 for row in rows))

    def test_posthoc_observed_arm_and_oracle_analysis_are_distinct(self) -> None:
        posthoc_arm = next(self.graph.subjects(SR.armName, Literal("posthoc_neighbor3")))
        self.assertEqual(self.graph.value(posthoc_arm, SR.scope), SR.Posthoc)
        self.assertEqual(self.graph.value(posthoc_arm, SR.interpretationStatus), Literal("POSTHOC_OBSERVED"))
        analysis = next(self.graph.subjects(RDF.type, SR.PosthocAnalysis))
        self.assertEqual(self.graph.value(analysis, SR.status), Literal("POSTHOC_ORACLE_ONLY"))

    def test_structural_mutations_are_rejected(self) -> None:
        graph = Graph() + self.graph
        membership = next(graph.subjects(RDF.type, SR.RationaleMembership))
        original_case = graph.value(membership, SR.case)
        other_sentence = next(sentence for sentence in graph.subjects(RDF.type, SR.Sentence)
                              if graph.value(sentence, SR.case) != original_case)
        graph.set((membership, SR.sentence, other_sentence))
        sentence = next(graph.subjects(RDF.type, SR.Sentence))
        selection = next(graph.subjects(RDF.type, SR.ArmSelection))
        graph.add((sentence, SR.selectedBy, selection))
        graph.set((sentence, SR["index"], Literal("zero")))
        source_only = next(graph.subjects(SR.armName, Literal("source_only")))
        graph.set((source_only, SR.status, Literal("OBSERVED")))
        arm = next(graph.subjects(SR.armName, Literal("posthoc_neighbor3")))
        graph.set((arm, SR.interpretationStatus, Literal("PREDECLARED_OBSERVED")))
        report = self.assert_rejected(graph)
        self.assertIn("same case", report)
        self.assertIn("ClosedConstraintComponent", report)
        self.assertIn("DatatypeConstraintComponent", report)
        self.assertIn("Predeclared and posthoc", report)

    def test_pass_fail_and_not_applicable_match_rationale_membership(self) -> None:
        self.assert_conforms(self.graph)
        graph = Graph() + self.graph
        failing_arm = next(
            arm for arm in graph.subjects(RDF.type, SR.ArmEvaluation)
            if graph.value(arm, SR.armName) == Literal("source_only")
            and graph.value(arm, SR.status) == Literal("FAIL")
        )
        graph.set((failing_arm, SR.status, Literal("PASS")))
        self.assert_rejected(graph)

if __name__ == "__main__":
    unittest.main()
