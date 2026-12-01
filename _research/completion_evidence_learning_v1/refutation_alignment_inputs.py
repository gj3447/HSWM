"""Restore only previously reviewed inputs from the pinned public SciFact release.

No model input is sent out. The only network read (when requested) is the public
distribution URL in the existing project lock. The original native case record is
validated first. The reserved HSWM evaluation plan is never read.
"""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import tarfile
from urllib.request import urlopen

from source_return_replay import pinned_json, require


HERE = Path(__file__).parent
PRIOR = "3f228adbea093fa19750d209e76db694aca5b99d97ac5874ae33bb7a296cceb4"


def serialize(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()


def restore(previous_path, archive_file=None):
    previous = json.loads(previous_path.read_bytes())
    receipt = pinned_json(HERE/"receipts"/(PRIOR+".json"),PRIOR)
    require(sha256(json.dumps(previous, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            == receipt["caseLogSha256"], "Prior private case snapshot differs from its committed receipt")
    lock = json.loads((HERE/"judgment-sources.v1.json").read_bytes())
    spec = lock["archive"]
    if archive_file:
        compressed = Path(archive_file).read_bytes()
    else:
        with urlopen(spec["url"], timeout=20) as response:
            compressed = response.read(spec["bytes"]+1)
    require(len(compressed)==spec["bytes"] and sha256(compressed).hexdigest()==spec["sha256"], "Wrong public archive")
    by_id = {k:c for cases in previous.values() for k,c in cases.items()}
    wanted_claims = {c["claimId"] for c in by_id.values()}
    wanted_docs = {c["documentId"] for c in by_id.values()}
    documents, questions = {}, {}
    with tarfile.open(fileobj=BytesIO(compressed),mode="r:gz") as tar:
        for entry in lock["files"]:
            members = [m for m in tar.getmembers() if m.isfile() and Path(m.name).name==entry["path"]]
            require(len(members)==1 and members[0].size==entry["bytes"], "Bad release member")
            raw = tar.extractfile(members[0]).read()
            require(sha256(raw).hexdigest()==entry["sha256"], "Wrong release member digest")
            for line in raw.splitlines():
                item = json.loads(line)
                if entry["path"]=="corpus.jsonl" and item["doc_id"] in wanted_docs:
                    documents[item["doc_id"]] = item
                elif entry["path"]!="corpus.jsonl" and item["id"] in wanted_claims:
                    questions[item["id"]] = item["claim"]

    inputs, expected = {}, {}
    for uid, row in sorted(by_id.items()):
        doc = documents[row["documentId"]]
        question = questions[row["claimId"]]
        source = {"documentId":row["documentId"],"title":doc["title"],
                  "sentences":[{"index":i,"text":t} for i,t in enumerate(doc["abstract"])]}
        require(sha256(serialize(source)).hexdigest()==row["sourceSha256"], "Original evidence does not match the trace")
        inputs[uid] = [question,doc["abstract"]]
        expected[uid] = {"sourceSha256":row["sourceSha256"],"questionSha256":sha256(question.encode()).hexdigest()}
    require(len(inputs)==30, "Unexpected cohort size")
    return {"previous":previous,"inputs":inputs,"expected":expected,"repeats":None,
            "sourceArchiveSha256":spec["sha256"],"priorReceiptSha256":PRIOR}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous",type=Path,default=Path(".hswm-local/comparison-refutation-20261129/cases.json"))
    parser.add_argument("--public-archive",type=Path)
    parser.add_argument("--out",type=Path,required=True)
    args=parser.parse_args()
    raw=serialize(restore(args.previous,args.public_archive))
    args.out.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    if args.out.exists():
        require(args.out.read_bytes()==raw,"Existing private snapshot differs")
    else:
        with args.out.open("xb") as handle:
            os.fchmod(handle.fileno(),0o600)
            handle.write(raw)
    print(sha256(raw).hexdigest(),len(raw))
