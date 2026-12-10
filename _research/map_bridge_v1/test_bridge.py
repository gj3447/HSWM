import unittest
from bridge import aliases, mentions, second_source
from study import sha


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.entries=[[title,str(i)] for i,title in enumerate(["First Story","Runner Up","Café Noir (film)","Fourth Film","Aida (1997)",
                      "Aida (2003)","X","The Pearl","Quiet River","Final Song"])]
        self.ranks=list(range(10))

    def test_actual_source_span_and_depth(self):
        ss=["First sentence only.","문서: Café—NOIR appears here."]
        body=second_source("body-cue",self.entries,self.ranks,"Who made the movie?",ss)
        self.assertEqual(body["second"],2)
        w=body["witness"];self.assertEqual((w["sentence"],w["mentioned"],w["target"]),(1,2,2))
        fragment=ss[1].encode()[w["startByte"]:w["endByte"]]
        self.assertEqual(fragment,"Café—NOIR".encode());self.assertEqual(sha(fragment),w["fragmentSha256"])
        self.assertEqual(second_source("lead-cue",self.entries,self.ranks,"Who made the movie?",ss)["second"],1)

    def test_sham_preserves_cue_bytes_and_rotates_only_eligible_target(self):
        ss=["Café Noir (film) and Quiet River."]
        body=second_source("body-cue",self.entries,self.ranks,"What movie?",ss)
        sham=second_source("rotated-cue",self.entries,self.ranks,"What movie?",ss)
        self.assertEqual([r["fragmentSha256"] for r in body["matches"]],[r["fragmentSha256"] for r in sham["matches"]])
        self.assertEqual((body["second"],sham["second"]),(2,3));self.assertNotIn(0,[r["target"] for r in sham["matches"]])

    def test_ambiguous_alias_and_short_title_do_not_create_links(self):
        result=second_source("body-cue",self.entries,self.ranks,"What movie?",["Aida and X."])
        self.assertEqual((result["reason"],result["second"],result["matches"]),("NO_MENTION",1,[]))
        hits=mentions(["Aida (2003)"],aliases(self.entries),0)
        self.assertEqual([r["mentioned"] for r in hits],[5])

    def test_question_named_baseline_is_protected_across_interventions(self):
        for mode in ("lead-cue","body-cue","rotated-cue"):
            r=second_source(mode,self.entries,self.ranks,"Who appeared in Runner-Up?",["Quiet River."])
            self.assertEqual((r["reason"],r["second"]),("QUESTION_NAMES_BASELINE",1))


if __name__=="__main__":unittest.main()
