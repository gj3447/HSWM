"""Synthetic negative tests for source semantic repair evidence graphs."""

from __future__ import annotations

from pathlib import Path
import unittest

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF

from source_semantic_repair_graph import write_turtle


HERE = Path(__file__).resolve().parent
SHAPES = HERE / "source-semantic-repair-shapes.ttl"
QUERY = HERE / "source-semantic-repair-decisions.rq"
SR = Namespace("urn:hswm:source-semantic-repair:v1:")
SHA_A = "a" * 64
SHA_B = "b" * 64
SHA_C = "c" * 64


def case(
    *,
    verdict: str = "REFUTED",
    status: str = "REFUTED",
    retrieval: str = "FOUND",
    selected: list[int] | None = None,
    groups: list[list[int]] | None = None,
    checked_quotes: list[dict] | None = None,
    comparison_record: dict | None = None,
) -> dict:
    result = {
        "sourceSha256": SHA_A,
        "judgeTrace": SHA_B,
        "analysisTrace": SHA_C,
        "historicalVerdict": verdict,
        "refutationStatus": status,
        "refutationReason": "SYNTHETIC_FIXTURE",
        "retrievalStatus": retrieval,
        "baseline": [0, 1],
        "selected": selected if selected is not None else [2, 3],
        "comparisonIndices": [0, 1, 2, 3],
        "certificate": [2, 3],
        "referenceGroups": groups if groups is not None else [[2, 3]],
        "relation": verdict,
    }
    if checked_quotes is None:
        checked_quotes = [{"index": 2, "sha256": "d" * 64}] if status == "REFUTED" else []
    if checked_quotes:
        result["checkedQuotes"] = checked_quotes
    if comparison_record is not None:
        result["comparisonRecord"] = comparison_record
    return result


class SourceSemanticRepairGraphTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cases = {
            "development": {
                "case-refuted": case(comparison_record={
                    "index": 2,
                    "endpoint": "synthetic endpoint",
                    "unit": "rate",
                    "denominator": None,
                    "population": "synthetic source population",
                    "kind": "synthetic paired observation",
                    "groups": [{"group": "baseline", "value": 0.25}, {"group": "selected", "value": 0.5}],
                }),
                "case-review": case(status="REVIEW_REQUIRED", retrieval="NOT_TRIGGERED", selected=[2], groups=[[2, 3]]),
            },
            "transfer": {
                "case-supported": case(verdict="SUPPORTED", status="NOT_APPLICABLE", retrieval="FOUND", groups=[[2]]),
            },
        }
        cls.turtle = write_turtle(cls.cases)
        cls.graph = Graph().parse(data=cls.turtle, format="turtle")
        cls.shapes = Graph().parse(SHAPES, format="turtle")

    def assert_conforms(self, graph: Graph) -> None:
        conforms, _results, report = validate(graph, shacl_graph=self.shapes)
        self.assertTrue(conforms, report)

    def assert_rejected(self, graph: Graph) -> None:
        conforms, results, _report = validate(graph, shacl_graph=self.shapes)
        self.assertFalse(conforms)
        sh = Namespace("http://www.w3.org/ns/shacl#")
        self.assertTrue(any(results.subjects(RDF.type, sh.ValidationResult)))

    def test_projection_shacl_and_focused_query(self) -> None:
        self.assertEqual(self.turtle, write_turtle(self.cases))
        self.assert_conforms(self.graph)
        rows = list(self.graph.query(QUERY.read_text()))
        self.assertEqual(
            [(str(row.group), float(row.value)) for row in rows if str(row.caseId) == "case-refuted"],
            [("baseline", 0.25), ("selected", 0.5)],
        )
        self.assertEqual(
            {(str(row.caseId), str(row.status)) for row in rows},
            {
                ("case-refuted", "REFUTED"),
                ("case-review", "REVIEW_REQUIRED"),
                ("case-supported", "NOT_APPLICABLE"),
            },
        )
        self.assertNotIn("private original text", self.turtle.lower())

    def test_cross_case_sentence_coverage_forgery_and_reverse_edge_are_rejected(self) -> None:
        graph = Graph() + self.graph
        member = next(graph.subjects(RDF.type, SR.SelectionMembership))
        other = next(
            sentence for sentence in graph.subjects(RDF.type, SR.SentenceReference)
            if graph.value(sentence, SR.case) != graph.value(member, SR.case)
        )
        graph.set((member, SR.sentence, other))
        decision = next(graph.subjects(RDF.type, SR.RefutationDecision))
        graph.set((decision, SR.selectedCoverage, Literal("FAIL")))
        quote = next(graph.subjects(RDF.type, SR.CheckedQuote))
        graph.set((quote, SR.sentence, other))
        graph.add((other, SR.selectedBy, member))
        self.assert_rejected(graph)

    def test_status_and_selection_coverage_are_separate_observations(self) -> None:
        reviewed = case(status="REVIEW_REQUIRED", retrieval="NOT_TRIGGERED", selected=[2, 3])
        issued = case(status="REFUTED", retrieval="NO_ELIGIBLE_COMPARISON", groups=[])
        graph = Graph().parse(
            data=write_turtle({"development": {"reviewed": reviewed, "issued": issued}}),
            format="turtle",
        )
        self.assert_conforms(graph)
        decisions = list(graph.subjects(RDF.type, SR.RefutationDecision))
        statuses = {str(graph.value(item, SR.refutationStatus)) for item in decisions}
        coverage = {str(graph.value(item, SR.selectedCoverage)) for item in decisions}
        self.assertEqual(statuses, {"REVIEW_REQUIRED", "REFUTED"})
        self.assertEqual(coverage, {"PASS", "NOT_APPLICABLE"})

    def test_nonrefuted_and_not_applicable_statuses_are_checked(self) -> None:
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": case(verdict="REFUTED", status="NOT_APPLICABLE")}})
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": case(verdict="SUPPORTED", status="REFUTED")}})
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": case(checked_quotes=[])}})

    def test_writer_rejects_raw_text_and_wrong_case_fields(self) -> None:
        invalid = case()
        invalid["sentenceText"] = "must not enter shared graph"
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": invalid}})
        invalid = case()
        invalid["selected"] = [2, 2]
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": invalid}})

    def test_comparison_record_is_nary_and_source_bound(self) -> None:
        record = {
            "index": 2,
            "endpoint": "claim comparison endpoint",
            "unit": "fraction",
            "denominator": 8,
            "population": "synthetic source population",
            "kind": "minimal-pair observation",
            "groups": [{"group": "claim", "value": 0.5}, {"group": "counterclaim", "value": 0.25}],
        }
        graph = Graph().parse(data=write_turtle({"development": {"comparison": case(comparison_record=record)}}), format="turtle")
        self.assert_conforms(graph)
        comparison = next(graph.subjects(RDF.type, SR.ComparisonRecord))
        source = graph.value(comparison, SR.sourceSentence)
        self.assertEqual(graph.value(source, SR["index"]), Literal(2))
        self.assertEqual(len(list(graph.subjects(SR.comparison, comparison))), 2)
        invalid = dict(record)
        invalid["groups"] = [{"group": "claim", "value": 0.5}, {"group": "claim", "value": 0.25}]
        with self.assertRaises(ValueError):
            write_turtle({"development": {"bad": case(comparison_record=invalid)}})
        invalid = dict(record)
        invalid["index"] = 9
        graph = Graph().parse(data=write_turtle({"development": {"bad": case(comparison_record=invalid)}}), format="turtle")
        self.assert_rejected(graph)


if __name__ == "__main__":
    unittest.main()
