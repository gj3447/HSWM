"""Decision boundaries for refutation replay; all premises are authored fixtures."""

import unittest

from refutation_alignment_replay import assess, corroboration, nli_check, review_flags
from refutation_relation_witness import relation_witness


class FixedScores:
    def __init__(self, values, truncated=False):
        self.values=iter(values)
        self.truncated=truncated
        self.inputs=[]

    def score(self,premise,hypothesis):
        self.inputs.append((premise,hypothesis))
        c=next(self.values)
        return {"contradiction":c,"neutral":(1-c)/2,"entailment":(1-c)/2,"truncated":self.truncated}


def repeats():
    return [{"seed":i, "indices":[0], "verdict":"R", "traceSha256":str(i)*64} for i in (1,2)]


class AlignmentTests(unittest.TestCase):
    def test_scores_need_control_and_margin(self):
        q="The lamps are overpriced."
        for values,passed in (([.90,.86],False),([.79,.10],False),([.91,.40],True)):
            with self.subTest(values=values):
                model=FixedScores(values)
                r=nli_check(model,q,["The lamps were inexpensive.", "The lamps are blue."],[0])
                self.assertIs(r["passes"],passed)
                self.assertEqual(model.inputs,[(s,q) for s in ("The lamps were inexpensive.","The lamps are blue.")])
        self.assertFalse(nli_check(FixedScores([.99,.1],True),q,["a","b"],[0])["passes"])
        self.assertEqual(nli_check(FixedScores([.99]),q,["a"],[0])["status"],"NO_MATCHED_CONTROL")

    def test_disagreement_and_missing_signals(self):
        signals=repeats()
        signals[1]["indices"]=[1]
        self.assertFalse(corroboration([0],signals)["passes"])
        signals[1].update(traceSha256=None,verdict="INVALID_OUTPUT",indices=[])
        self.assertFalse(corroboration([0],signals)["available"])
        self.assertFalse(corroboration([0],None)["available"])

    def test_scores_and_seed_agreement_never_certify(self):
        previous={"historicalVerdict":"REFUTED","certificate":[0],"lexicallyAbsentGapTerms":[],
                  "refutationStatus":"REVIEW_REQUIRED","selected":[1,2]}
        def trial(model):
            return assess("The fare is always high.",["Reported costs fluctuate.","The station has a roof."],
                          previous,repeats(),model)
        joined=trial(FixedScores([.97,.30]))
        self.assertEqual(joined["disposition"],"MODEL_AND_REPEAT_REVIEW_CANDIDATE")
        self.assertFalse(joined["automatic"])
        self.assertEqual(joined["reopenedOutsideTop3"],[0])
        fallback=trial(None)
        self.assertEqual(fallback["disposition"],"REPEATED_CITATION_REVIEW")
        self.assertEqual(fallback["nli"]["status"],"NOT_RUN")
        previous["lexicallyAbsentGapTerms"]=["fare"]
        self.assertEqual(trial(FixedScores([.97,.1]))["disposition"],"HOLD_MISSING_COMPONENT")

    def test_scope_cues_are_not_verdicts(self):
        flags=review_flags("The fee had no effect.",["The fee was projected to reduce the rate."],{})
        self.assertIn("FORECAST_IN_CITATION_CHECK_AGAINST_CLAIM",flags)
        flags=review_flags("Completion rates were equal.",["The ratio for completion or cancellation was low."],{})
        self.assertIn("COMPOSITE_ENDPOINT_IN_CITATION",flags)

    def test_subordinate_subject_and_contradictory_antecedent(self):
        q="The dam impedes water flow and mixing, resulting in lower output."
        s="The dam stands nearby and the pump interacts with the channel to promote water flow and mixing."
        self.assertNotEqual(relation_witness(q,[s],[0])["family"],"OPPOSED_SUBCLAUSE")
        q="participant old increased object size for population adults at time morning under condition shade."
        second="this measurement was decreased by participant old for population adults at time morning under condition shade."
        self.assertEqual(relation_witness(q,[q,second],[0,1])["status"],"REVIEW")

    def test_natural_active_passive_and_scope(self):
        q="The levy increased the net cost among shops during spring under rationing."
        ref="The net cost was lowered by the levy among shops during spring under rationing."
        self.assertEqual(relation_witness(q,[ref],[0])["status"],"VERIFIED")
        for other in (ref.replace("spring","autumn"), ref.replace("shops","docks"), ref.replace("lowered","raised"),
                      ref.replace("was lowered","was possibly lowered"), ref.replace("net cost","total cost"),
                      ref.replace("the levy","the loan"), ref.replace("rationing","monitoring")):
            self.assertEqual(relation_witness(q,[other],[0])["status"],"REVIEW")
        self.assertEqual(relation_witness(q,[ref,q],[0])["status"],"REVIEW")


if __name__=="__main__":
    unittest.main()
