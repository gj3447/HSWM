"""Outcome and negative-control checks independent of the private SciFact packet."""

import unittest

from review_evidence_guards import missing_component, projection_only


class ForecastTests(unittest.TestCase):
    question = "Taxation of sweet drinks had no effect on the incidence rate of condition X in India."
    sentences = (
        "We estimated the effects of a policy in India.",
        "A simulation modeled a sweet drinks tax in Indian populations.",
        "The sweet drinks tax was projected to reduce condition X incidence by 1.6% in India.",
    )

    def test_estimate_is_scoped_to_projection(self):
        result = projection_only(self.question, self.sentences, [2])
        self.assertEqual(result["indices"], [0, 1, 2])
        self.assertEqual(result["reportedDecreasePercent"], 1.6)
        self.assertEqual(result["realizedEffect"], "UNMEASURED_BY_THIS_ESTIMATE")

    def test_unsupported_forecasts_are_held(self):
        for old, new in [
            ("in India.", "in Canada."),
            ("sweet drinks", "parking"),
            ("condition X", "condition Y"),
            ("projected to", "observed to"),
            ("reduce", "increase"),
            ("reduce", "not reduce"),
        ]:
            with self.subTest(old=old, new=new):
                changed = [*self.sentences[:2], self.sentences[2].replace(old, new)]
                self.assertTrue(projection_only(self.question, changed, [2])["status"].startswith("HOLD"))
        self.assertTrue(projection_only(self.question, self.sentences, [0])["status"].startswith("HOLD"))


class MissingComponentTests(unittest.TestCase):
    def test_missing_component_is_not_a_refutation(self):
        previous = {
            "lexicallyAbsentGapTerms": ["spring"],
            "certificate": [0],
            "refutationStatus": "REVIEW_REQUIRED",
        }
        sentences = ["The lever moved."]
        result = missing_component("The spring moved the lever.", sentences, previous)
        self.assertEqual(
            (result["status"], result["automaticRefutation"]), ("INSUFFICIENT_CITED_BASIS", False)
        )
        mentioned = missing_component(
            "The spring moved the lever.", ["The lever is next to a spring."], previous
        )
        self.assertEqual(mentioned["status"], "HOLD_NO_VERIFIED_LITERAL_GAP")


if __name__ == "__main__":
    unittest.main()
