"""Exercise both repairs through the application entry point on minimal contrast pairs."""

from hashlib import sha256
import json
import unittest

from source_semantic_repair import gap_terms, observation_text, repair_decision


def run(question, sentences, verdict="INSUFFICIENT", indices=(), analysis="", mutate=None):
    source = json.dumps({"documentId": 1, "sentences": [
        {"index": i, "text": text} for i,text in enumerate(sentences)
    ]}).encode()
    history = {
        "sourceSha256":sha256(source).hexdigest(), "questionSha256":sha256(question.encode()).hexdigest(),
        "analysis":analysis, "verdict":verdict, "indices":list(indices),
    }
    if mutate:
        history.update(mutate)
    return repair_decision(source, question, history)


class RepairBoundaryTests(unittest.TestCase):
    def test_average_vs_comparable_groups_at_same_index(self):
        q = "Which group had higher response?"
        positive = run(q, ["Group A had 15/100 response, whereas Group B had 5/100 response."])
        insufficient = run(q, ["The average response across all groups was 10 per 100."])
        self.assertEqual(positive["comparisonIndices"], [0])
        self.assertEqual(insufficient["comparisonIndices"], [])
        for item in (positive, insufficient):
            self.assertEqual(item["historicalVerdict"], "INSUFFICIENT")
            self.assertEqual(item["comparisonEvidenceUse"], "RETRIEVAL_ONLY")
            self.assertEqual(item["refutationStatus"], "NOT_APPLICABLE")

    def test_nonempty_historical_certificate_skips_measure_search(self):
        res = run("Which group had higher response?", ["Group A had 15/100 response, whereas Group B had 5/100 response."],
                  verdict="SUPPORTED", indices=[0])
        self.assertEqual(res["retrievalStatus"], "NOT_TRIGGERED")
        self.assertEqual(res["baseline"], res["selected"])

    def test_minimal_pair_omission_vs_direct_opposite(self):
        q = "The marker is active in treated adults."
        omitted = run(q, ["The marker was measured in treated adults."], "REFUTED", [0])
        opposed = run(q, ["The marker is not active in treated adults."], "REFUTED", [0])
        self.assertNotEqual(omitted["refutationStatus"], "REFUTED")
        self.assertEqual(opposed["refutationStatus"], "REFUTED")
        self.assertEqual(opposed["refutationAudit"]["checked_indices"], [0])

    def test_irrelevant_qualifier_does_not_validate_a_refutation(self):
        result = run("The marker is active in treated adults.",
                     ["The marker is not active in untreated adults."], "REFUTED", [0])
        self.assertNotEqual(result["refutationStatus"], "REFUTED")

    def test_reversing_comparator_does_not_create_a_causal_judgment(self):
        q = "Which group had higher response?"
        old = run(q, ["Group A had 15/100 response, whereas Group B had 5/100 response."])
        new = run(q, ["Group B had 15/100 response, whereas Group A had 5/100 response."])
        self.assertEqual(old["comparisonIndices"], new["comparisonIndices"])
        self.assertNotEqual(old["comparison"]["comparisons"][0]["measurements"],
                            new["comparison"]["comparisons"][0]["measurements"])
        self.assertEqual(new["historicalVerdict"],"INSUFFICIENT")

    def test_packet_from_another_revision_or_question_is_rejected(self):
        for field in ("sourceSha256","questionSha256"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                run("The marker exists.", ["The marker exists."], mutate={field:"a"*64})

    def test_structured_observation_cannot_import_claim_or_gap(self):
        self.assertEqual(observation_text("OBS: size; CLAIM: mortality; GAP: unknown"), "size")
        self.assertEqual(observation_text("CLAIM: OBS: mortality"), "")
        self.assertEqual(gap_terms("The valve uses a relay", "OBS: valve; CLAIM: relay; GAP: relay not mentioned [0]",
                                   ["The valve is open."]), ["relay"])
        self.assertEqual(gap_terms("The valve uses a relay", "OBS: valve; CLAIM: relay; GAP: relay not mentioned [0]",
                                   ["The relay is connected."]), [])

    def test_matching_sample_sizes_do_not_manufacture_a_common_rate_denominator(self):
        result = run("Which group had higher response per 1000?",
                     ["Group A had 12% response (n=100), whereas Group B had 6% response (n=100)."])
        self.assertEqual(result["comparisonIndices"], [])

    def test_fraction_denominators_cannot_be_silently_relabelled_equal(self):
        result = run("Which group had higher response?",
                     ["Group A had 15/100 response, whereas Group B had 5/200 response."])
        self.assertEqual(result["comparisonIndices"], [])

    def test_equal_measured_values_remain_a_comparison_not_a_causal_verdict(self):
        result = run("Which group had higher response?",
                     ["Group A had 5/100 response, whereas Group B had 5/100 response."])
        self.assertEqual(result["comparisonIndices"], [0])
        self.assertEqual(result["comparisonEvidenceUse"], "RETRIEVAL_ONLY")

    def test_human_measurement_does_not_stand_for_animal_population(self):
        result = run("Were conditions healthier for female infant mice?",
                     ["The neonatal survival was 85 in boys and 90 in girls per 1000 live births."],
                     analysis="OBS: survival measured; CLAIM: safe conditions; GAP: none")
        self.assertEqual(result["comparisonIndices"], [])

    def test_qualitative_proxy_keeps_the_source_endpoint_and_population(self):
        result = run("Did the change produce healthier conditions for male infants?",
                     ["The neonatal survival was 85 in boys and 90 in girls per 1000 live births."],
                     analysis="OBS: survival was measured; CLAIM: healthier environment; GAP: none")
        self.assertEqual(result["comparisonIndices"], [0])
        item, = result["comparison"]["comparisons"]
        self.assertEqual((item["endpoint"], item["rate_population"]), ("neonatal survival", "live births"))
        self.assertEqual(item["proxy"]["status"], "FAMILY_ONLY_CAUSAL_NOT_ESTABLISHED")
        self.assertEqual(result["historicalVerdict"], "INSUFFICIENT")


if __name__ == "__main__":
    unittest.main()
