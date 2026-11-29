"""Synthetic RDF and SHACL tests for source-return bundle decisions."""

from __future__ import annotations

from pathlib import Path
import unittest

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF

from source_return_bundle_graph import GRAPH_FIELDS, write_turtle


HERE = Path(__file__).resolve().parent
SHAPES = HERE / "source-return-bundle-shapes.ttl"
DECISIONS = HERE / "source-return-bundle-decisions.rq"
SR = Namespace("urn:hswm:source-return-bundle:v1:")
SHA_A = "a" * 64
SHA_B = "b" * 64
SHA_C = "c" * 64


def case(*, accepted: bool = True, selected: list[int] | None = None) -> dict:
    return {
        "sourceSha256": SHA_A,
        "analysisTrace": SHA_B,
        "judgeTrace": SHA_C,
        "referenceGroups": [[1, 2]],
        "relation": "SUPPORTED",
        "lexical": [0, 1, 3],
        "pool": [0, 1, 2, 3],
        "certificate": [1, 2] if accepted else [],
        "selected": selected if selected is not None else ([1, 2, 0] if accepted else [0, 1, 3]),
        "reason": "CERTIFICATE_ACCEPTED" if accepted else "CERTIFICATE_ABSENT",
        "accepted": accepted,
        "support_status": (
            "HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED"
            if accepted else "UNCONFIRMED_SEARCH_CANDIDATE"
        ),
    }


class SourceReturnBundleGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cohorts = {
            "development": {"case-a": case()},
            "transfer": {"case-b": {**case(accepted=False), "relation": "INSUFFICIENT", "referenceGroups": []}},
        }
        cls.turtle = write_turtle(cls.cohorts)
        cls.graph = Graph().parse(data=cls.turtle, format="turtle")
        cls.shapes = Graph().parse(SHAPES, format="turtle")

    def assert_conforms(self, graph: Graph) -> None:
        conforms, _results, report = validate(graph, shacl_graph=self.shapes)
        self.assertTrue(conforms, report)

    def assert_rejected(self, graph: Graph) -> None:
        conforms, results, _report = validate(graph, shacl_graph=self.shapes)
        self.assertFalse(conforms)
        self.assertTrue(any(results.subjects(RDF.type, Namespace("http://www.w3.org/ns/shacl#").ValidationResult)))

    def test_deterministic_projection_and_decision_query(self) -> None:
        self.assertEqual(self.turtle, write_turtle(self.cohorts))
        self.assert_conforms(self.graph)
        rows = list(self.graph.query(DECISIONS.read_text()))
        self.assertEqual([(str(row.cohortId), str(row.caseId), str(row.transition)) for row in rows], [
            ("development", "case-a", "GAIN"),
            ("transfer", "case-b", "NOT_APPLICABLE"),
        ])
        self.assertNotIn("private original text", self.turtle.lower())

    def test_cross_case_membership_reverse_reference_and_wrong_status_are_rejected(self) -> None:
        graph = Graph() + self.graph
        membership = next(graph.subjects(RDF.type, SR.BundleMembership))
        other_sentence = next(
            sentence for sentence in graph.subjects(RDF.type, SR.SentenceReference)
            if graph.value(sentence, SR.case) != graph.value(membership, SR.case)
        )
        graph.set((membership, SR.sentence, other_sentence))
        sentence = next(graph.subjects(RDF.type, SR.SentenceReference))
        graph.add((sentence, SR.selectedBy, membership))
        decision = next(graph.subjects(RDF.type, SR.DecisionAudit))
        graph.set((decision, SR.selectedStatus, Literal("FAIL")))
        self.assert_rejected(graph)

    def test_fallback_sequence_mismatch_and_support_promotion_are_rejected(self) -> None:
        graph = Graph() + self.graph
        decision = next(
            item for item in graph.subjects(RDF.type, SR.DecisionAudit)
            if graph.value(item, SR.accepted) == Literal(False)
        )
        selected = graph.value(decision, SR.selectedBundle)
        member = next(graph.subjects(SR.bundle, selected))
        graph.set((member, SR.selectionOrder, Literal(2)))
        graph.set((decision, SR.supportStatus, Literal("HISTORICAL_CERTIFICATE_NOT_SUPPORT_CONFIRMED")))
        self.assert_rejected(graph)

    def test_writer_rejects_truncated_or_over_limit_certificate_and_raw_text(self) -> None:
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": case(selected=[1, 0])}})
        invalid = case()
        invalid["certificate"] = [0, 1, 2, 3, 4, 5]
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": invalid}})
        invalid = case()
        invalid["sentence_text"] = "must never enter the graph"
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": invalid}})

    def test_rejected_historical_certificate_is_preserved_without_promoting_support(self) -> None:
        rejected = case(accepted=False)
        rejected["certificate"] = [7, 5, 4, 2]
        rejected["reason"] = "CERTIFICATE_OUTSIDE_CANDIDATE_POOL"
        graph = Graph().parse(
            data=write_turtle({"development": {"rejected": rejected}}),
            format="turtle",
        )
        self.assert_conforms(graph)
        certificate = next(graph.subjects(SR.bundleKind, Literal("certificate")))
        members = sorted(
            graph.subjects(SR.bundle, certificate),
            key=lambda member: int(graph.value(member, SR.selectionOrder)),
        )
        self.assertEqual([
            int(graph.value(graph.value(member, SR.sentence), SR["index"]))
            for member in members
        ], [7, 5, 4, 2])
        decision = next(graph.subjects(RDF.type, SR.DecisionAudit))
        self.assertEqual(graph.value(decision, SR.accepted), Literal(False))
        self.assertEqual(graph.value(decision, SR.supportStatus), Literal("UNCONFIRMED_SEARCH_CANDIDATE"))

    def test_graph_fields_are_a_whitelist(self) -> None:
        self.assertEqual(
            GRAPH_FIELDS,
            frozenset(case().keys()),
        )


if __name__ == "__main__":
    unittest.main()
