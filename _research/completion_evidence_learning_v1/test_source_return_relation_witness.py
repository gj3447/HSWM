"""Synthetic tests for the narrow relation witness grammar."""

from __future__ import annotations

import unittest

from refutation_relation_witness import relation_witness


QUESTION = "participant cohort-a increased object outcome-x for population adults at time day-seven under condition control."
PASSIVE = "object outcome-x was increased by participant cohort-a for population adults at time day-seven under condition control."


class RelationWitnessTests(unittest.TestCase):
    def test_active_passive_same_direction_is_not_a_refutation(self) -> None:
        result = relation_witness(QUESTION, [PASSIVE], [0])
        self.assertEqual((result["status"], result["reason"], result["family"]), (
            "REVIEW", "SAME_DIRECTION_SUPPORT_NOT_REFUTATION", None,
        ))
        self.assertEqual(result["indices"], [0])
        self.assertNotIn("cohort-a", repr(result))
        self.assertEqual(set(result["matched_roles"]), {"condition", "object", "participant", "population", "time"})

    def test_opposed_direction_and_no_change_families_are_verified(self) -> None:
        comparative_question = "participant cohort-a had higher object outcome-x than baseline group-b for population adults at time day-seven under condition control."
        comparative_evidence = "participant cohort-a had lower object outcome-x than baseline group-b for population adults at time day-seven under condition control."
        no_change_question = "participant cohort-a had no change in object outcome-x for population adults at time day-seven under condition control."
        no_change_evidence = "object outcome-x was increased by participant cohort-a for population adults at time day-seven under condition control."
        self.assertEqual(relation_witness(comparative_question, [comparative_evidence], [0])["family"], "OPPOSED_DIRECTION")
        self.assertEqual(relation_witness(no_change_question, [no_change_evidence], [0])["family"], "NO_CHANGE_CONTRAST")

    def test_role_scope_direction_and_order_changes_require_review(self) -> None:
        variants = [
            "object outcome-x was increased by participant cohort-b for population adults at time day-seven under condition control.",
            "object outcome-x was increased by participant cohort-a for population adults at time day-eight under condition control.",
        ]
        for evidence in variants:
            with self.subTest(evidence=evidence):
                self.assertEqual(relation_witness(QUESTION, [evidence], [0])["status"], "REVIEW")
        self.assertEqual(relation_witness(QUESTION, [PASSIVE, QUESTION], [1, 0])["reason"], "CITATION_ORDER_OR_SIZE_INVALID")

    def test_modal_statistics_causality_and_quotes_fall_outside_grammar(self) -> None:
        for evidence in (
            "object outcome-x may be increased by participant cohort-a for population adults at time day-seven under condition control.",
            "object outcome-x was increased by participant cohort-a for population adults at time day-seven under condition control if measured.",
            '"object outcome-x was increased by participant cohort-a for population adults at time day-seven under condition control."',
            "object outcome-x was increased by participant cohort-a for population adults at time day-seven under condition control significantly.",
        ):
            with self.subTest(evidence=evidence):
                self.assertEqual(relation_witness(QUESTION, [evidence], [0])["status"], "REVIEW")

    def test_explicit_antecedent_requires_one_prior_matching_statement(self) -> None:
        antecedent = "participant cohort-a decreased object outcome-x for population adults at time day-seven under condition control."
        dependent = "this measurement was decreased by participant cohort-a for population adults at time day-seven under condition control."
        result = relation_witness(QUESTION, [antecedent, dependent], [0, 1])
        self.assertEqual((result["status"], result["family"]), ("VERIFIED", "EXPLICIT_ANTECEDENT_PAIR"))
        self.assertEqual(relation_witness(QUESTION, [antecedent, dependent], [1, 0])["status"], "REVIEW")
        self.assertEqual(relation_witness(QUESTION, [antecedent, antecedent, dependent], [0, 2])["status"], "REVIEW")

    def test_source_internal_direction_conflict_requires_review(self) -> None:
        negative = "participant cohort-a decreased object outcome-x for population adults at time day-seven under condition control."
        result = relation_witness(QUESTION, [QUESTION, negative], [0])
        self.assertEqual((result["status"], result["reason"]), ("REVIEW", "SOURCE_INTERNAL_DIRECTION_CONFLICT"))

    def test_opposed_subclause_is_only_a_review_candidate(self) -> None:
        question = "The dam impedes water flow and mixing, resulting in lower output."
        evidence = "The dam is active during intake, and interacts with the channel to promote water flow and mixing."
        result = relation_witness(question, [evidence], [0])
        self.assertEqual((result["status"], result["reason"], result["family"]), (
            "REVIEW", "OPPOSED_SUBCLAUSE_REQUIRES_FULL_CLAUSE_REVIEW", "OPPOSED_SUBCLAUSE",
        ))

    def test_opposed_subclause_does_not_override_modal_or_role_change(self) -> None:
        question = "The dam impedes water flow and mixing, resulting in lower output."
        self.assertNotEqual(
            relation_witness(question, ["The dam may promote water flow and mixing."], [0])["family"],
            "OPPOSED_SUBCLAUSE",
        )
        self.assertNotEqual(
            relation_witness(question, ["The channel promotes water flow and mixing."], [0])["family"],
            "OPPOSED_SUBCLAUSE",
        )

    def test_ids_and_external_labels_are_not_api_inputs(self) -> None:
        with self.assertRaises(TypeError):
            relation_witness(QUESTION, [PASSIVE], [0], case_id="hidden")
        with self.assertRaises(TypeError):
            relation_witness(QUESTION, [PASSIVE], [0], verdict="REFUTED")


if __name__ == "__main__":
    unittest.main()
