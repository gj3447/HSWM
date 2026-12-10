from pathlib import Path
import tempfile
import unittest

from retrieval import encode, retrieve, score, selector, sha


class RetrievalTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.blind=Path(self.temp.name)
        (self.blind/"a").mkdir();(self.blind/"objects").mkdir()
        self.entries=[]
        for i in range(10):
            title=f"Film {i}"
            sentences=["The fuchsia clue." if i==7 else "Another film.",f"A note about {i}."]
            raw=encode({"title":title,"sentences":sentences});key=sha(raw)
            (self.blind/"objects"/key).write_bytes(raw);self.entries.append([title,key,sentences[0]])
        self.case={"id":"a","question":"fuchsia","maps":{}}
        for name in ("title","lead","rotated"):
            entries=[r[:2] for r in self.entries]
            if name!="title":
                for i,r in enumerate(entries):r.append(self.entries[(i+(name=="rotated"))%10][2])
            raw=encode(entries);self.case["maps"][name]=sha(raw);(self.blind/"a"/(name+".json")).write_bytes(raw)
        self.rank=selector()

    def read(self,arm,prior=0):return retrieve(self.blind,self.case,arm,self.rank,prior)

    def test_rotation_preserves_map_size_and_changes_only_pointer_use(self):
        lead=self.read("lead");rotated=self.read("rotated");gold=[[self.entries[7][1],0]]
        self.assertEqual(lead["mapBytes"],rotated["mapBytes"])
        self.assertTrue(score(lead,gold)["complete"]);self.assertFalse(score(rotated,gold)["complete"])
        self.assertEqual(rotated["shortlist"][0],self.entries[6][1])

    def test_byte_exhaustion_keeps_unread_source_out_of_observation(self):
        map_size=(self.blind/"a/title.json").stat().st_size
        result=self.read("title",65536-map_size)
        self.assertEqual((result["status"],result["opened"],result["returned"],result["totalReadBytes"]),("BYTE_LIMIT",[],[],65536))
        self.assertFalse(score(result,[[result["shortlist"][0],0]])["documentComplete"])

    def test_changed_source_rejected_before_issuing_a_reference(self):
        target=self.blind/"objects"/self.entries[7][1]
        target.write_bytes(target.read_bytes()+b" ")
        with self.assertRaisesRegex(ValueError,"source revision differs"):self.read("lead")


if __name__=="__main__":unittest.main()
