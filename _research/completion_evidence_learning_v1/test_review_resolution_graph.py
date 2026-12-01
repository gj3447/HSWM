"""Synthetic RDF and SHACL checks for review-resolution loop output."""

from __future__ import annotations

import unittest
from pathlib import Path

from pyshacl import validate
from rdflib import RDF, Graph, Literal, Namespace

from review_resolution_graph import write_turtle

HERE = Path(__file__).resolve().parent
SHAPES = HERE / "review-resolution-shapes.ttl"
QUERY = HERE / "review-resolution-cases.rq"
RR = Namespace("urn:hswm:review-resolution:v1:")
SHA = "a" * 64


def case(number: int, *, verified: bool = False) -> dict:
    return {
        "sourceSha256": SHA,
        "historicalVerdict": "REFUTED",
        "originalIndices": [0, 1],
        "newIndices": [2],
        "reviewDisposition": "OPPOSING_DIRECTION_IN_REVIEWED_SCOPE" if verified else "CONDITIONAL_FULLTEXT",
        "scope": "검토된 국소 범위와 전체 주장의 범위를 사람이 구분한다",
        "externalSources": [
            {
                "url": "https://example.org/fulltext/" + str(number),
                "sha256": "b" * 64,
                "locator": "section-" + str(number),
            }
        ],
        "negativeControl": "SYNTHETIC_ROLE_SCOPE_COUNTEREXAMPLE",
        "negativeControlPassed": verified,
        "terminalState": "VERIFIED" if verified else "BLOCKED",
    }


class ReviewResolutionGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cases = {f"scifact-{index}-100{index}": case(index, verified=index == 1) for index in range(1, 8)}
        cls.turtle = write_turtle(cls.cases)
        cls.graph = Graph().parse(data=cls.turtle, format="turtle")
        cls.shapes = Graph().parse(SHAPES, format="turtle")

    def assert_conforms(self, graph):
        conforms, _results, report = validate(graph, shacl_graph=self.shapes)
        self.assertTrue(conforms, report)

    def assert_rejected(self, graph):
        conforms, results, _report = validate(graph, shacl_graph=self.shapes)
        self.assertFalse(conforms)
        self.assertTrue(
            any(results.subjects(RDF.type, Namespace("http://www.w3.org/ns/shacl#").ValidationResult))
        )

    def test_deterministic_projection_and_query(self):
        self.assertEqual(self.turtle, write_turtle(self.cases))
        self.assert_conforms(self.graph)
        rows = list(self.graph.query(QUERY.read_text()))
        self.assertEqual(len(rows), 7)
        self.assertNotIn("source text", self.turtle)
        self.assertNotIn("token", self.turtle.lower())

    def test_cross_case_and_label_promotion_are_rejected(self):
        graph = Graph() + self.graph
        membership = next(graph.subjects(RDF.type, RR.IndexMembership))
        other = next(
            sentence
            for sentence in graph.subjects(RDF.type, RR.SentenceReference)
            if graph.value(sentence, RR.case) != graph.value(membership, RR.case)
        )
        graph.set((membership, RR.sentence, other))
        decision = next(
            item
            for item in graph.subjects(RDF.type, RR.DecisionAudit)
            if graph.value(item, RR.terminalState) == Literal("BLOCKED")
        )
        graph.set((decision, RR.terminalState, Literal("VERIFIED")))
        source_use = next(graph.subjects(RDF.type, Namespace("http://www.w3.org/ns/prov#").Usage))
        other_case = next(
            case
            for case in graph.subjects(RDF.type, RR.Case)
            if graph.value(case, RR.caseId) != graph.value(graph.value(source_use, RR.case), RR.caseId)
        )
        graph.set((source_use, RR.case, other_case))
        self.assert_rejected(graph)

    def test_missing_guard_is_rejected(self):
        graph = Graph() + self.graph
        verified = next(
            item
            for item in graph.subjects(RDF.type, RR.DecisionAudit)
            if graph.value(item, RR.terminalState) == Literal("VERIFIED")
        )
        graph.remove((verified, RR.negativeControlPassed, None))
        self.assert_rejected(graph)

    def test_cross_case_index_set_is_rejected(self):
        graph = Graph() + self.graph
        membership = next(graph.subjects(RDF.type, RR.IndexMembership))
        other_set = next(
            index_set
            for index_set in graph.subjects(RDF.type, RR.IndexSet)
            if graph.value(index_set, RR.case) != graph.value(membership, RR.case)
        )
        graph.set((membership, RR.indexSet, other_set))
        self.assert_rejected(graph)

    def test_source_use_role_missing_is_rejected(self):
        graph = Graph() + self.graph
        source_use = next(graph.subjects(RDF.type, RR.ExternalSourceUse))
        graph.remove((source_use, RR.role, None))
        self.assert_rejected(graph)

    def test_missing_decision_is_rejected(self):
        graph = Graph() + self.graph
        decision = next(
            item
            for item in graph.subjects(RDF.type, RR.DecisionAudit)
            if graph.value(item, RR.terminalState) == Literal("BLOCKED")
        )
        graph.remove((decision, RDF.type, RR.DecisionAudit))
        self.assert_rejected(graph)

    def test_decision_set_missing_and_cross_case_are_rejected(self):
        graph = Graph() + self.graph
        decision = next(graph.subjects(RDF.type, RR.DecisionAudit))
        graph.remove((decision, RR.originalSet, None))
        self.assert_rejected(graph)
        graph = Graph() + self.graph
        decision = next(graph.subjects(RDF.type, RR.DecisionAudit))
        other_set = next(
            index_set
            for index_set in graph.subjects(RDF.type, RR.IndexSet)
            if graph.value(index_set, RR.case) != graph.value(decision, RR.case)
        )
        graph.set((decision, RR.additionalSet, other_set))
        self.assert_rejected(graph)

    def test_empty_fixed_run_is_rejected(self):
        graph = Graph()
        graph.add((RR["run/review-resolution"], RDF.type, RR.ReviewResolutionRun))
        self.assert_rejected(graph)

    def test_overlap_and_unknown_raw_text_are_rejected(self):
        overlap = case(1)
        overlap["newIndices"] = [1]
        with self.assertRaises(ValueError):
            write_turtle({"scifact-1-1001": overlap} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)})
        raw = case(1)
        raw["source_text"] = "must not be projected"
        with self.assertRaises(ValueError):
            write_turtle({"scifact-1-1001": raw} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)})

    def test_verified_requires_negative_guard(self):
        bad = case(1, verified=True)
        bad["negativeControlPassed"] = False
        with self.assertRaises(ValueError):
            write_turtle({"scifact-1-1001": bad} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)})

    def test_human_scoped_verified_is_allowed_and_automatic_promotion_is_rejected(self):
        accepted = case(1, verified=True)
        accepted["historicalVerdict"] = "INSUFFICIENT"
        accepted["externalSources"] = []
        self.assertIn(
            "VERIFIED",
            write_turtle(
                {"scifact-1-1001": accepted} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)}
            ),
        )
        graph = Graph() + self.graph
        decision = next(item for item in graph.subjects(RDF.type, RR.DecisionAudit))
        graph.set((decision, RR.automatic, Literal(True)))
        self.assert_rejected(graph)

    def test_fulltext_disposition_requires_provenance_but_other_cases_allow_empty_list(self):
        fulltext = case(1)
        fulltext["reviewDisposition"] = "FULLTEXT_FOUND_CONDITIONAL"
        fulltext["externalSources"] = []
        with self.assertRaises(ValueError):
            write_turtle({"scifact-1-1001": fulltext} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)})
        abstract_only = case(1)
        abstract_only["externalSources"] = []
        self.assertIn(
            "scifact-1-1001",
            write_turtle(
                {"scifact-1-1001": abstract_only} | {f"scifact-{i}-100{i}": case(i) for i in range(2, 8)}
            ),
        )


if __name__ == "__main__":
    unittest.main()
