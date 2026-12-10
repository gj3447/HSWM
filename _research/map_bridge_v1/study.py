"""Pin the fresh cohort and split retrieval inputs from the annotation channel."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import unicodedata

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
PRIOR=HERE.parent/"map_resolution_v1"
sys.path.insert(0,str(PRIOR))
from retrieval import encode, load, put, require, selector, sha

PROGRAM=load(HERE/"protocol.jsonld")
OLD=load(PRIOR/"cohort.json")
NS="urn:hswm:map-bridge:v1:"


def fold(text): return unicodedata.normalize("NFC",text).casefold()


def eligible(row):
    ctx=row["context"]; titles=ctx["title"]; sentences=ctx["sentences"]
    return (re.search(r"\b(?:films?|movies?)\b",row["question"],re.I) and
            len(titles)==len(sentences)==len(set(map(fold,titles)))==10 and
            all(t.strip() and ss and ss[0].strip() and all(isinstance(s,str) for s in ss)
                for t,ss in zip(titles,sentences)))


def prepare(parquet,out):
    import pyarrow.parquet as pq
    require(sha(parquet.read_bytes())==PROGRAM["datasetSha256"],"different upstream data")
    source=pq.ParquetFile(parquet)
    require(source.metadata.num_rows==7405,"unexpected split")
    pool={}
    for batch in source.iter_batches(batch_size=128,columns=["id","question","context"]):
        for row in batch.to_pylist():
            if eligible(row):
                require(row["id"] not in pool,"duplicate candidate")
                pool[row["id"]]=row
    old_titles,old_questions=set(),set()
    for c in OLD["cases"]:
        row=pool[c["caseId"]]
        require(sha(row["question"].encode())==c["questionSha256"],"prior cohort question changed")
        old_questions.add(fold(row["question"]))
        old_titles.update(map(fold,row["context"]["title"]))
    seen_titles=set(old_titles);seen_questions=set(old_questions);chosen=[]
    for id_ in sorted(pool,key=lambda i:sha((PROGRAM["cohortSalt"]+"/"+i).encode())):
        row=pool[id_]; names=set(map(fold,row["context"]["title"]));question=fold(row["question"])
        if seen_titles & names or question in seen_questions:continue
        seen_titles.update(names);seen_questions.add(question);chosen.append(row)
        if len(chosen)==PROGRAM["auditCases"]:break
    require(len(chosen)==PROGRAM["auditCases"],"insufficient disjoint questions")
    out.mkdir(mode=0o700,exist_ok=False,parents=True)
    cases=[]; catalogue={}; public=[]
    for row in chosen:
        id_,q,ctx=row["id"],row["question"],row["context"]
        docs=sorted(zip(ctx["title"],ctx["sentences"],strict=True),key=lambda pair:sha((id_+"/"+pair[0]).encode()))
        maps={};entries=[]; keys=[]
        for title,ss in docs:
            raw=encode({"title":title,"sentences":ss});key=sha(raw)
            put(out/"blind"/"objects"/key,raw);keys.append(key);entries.append([title,key,ss[0]])
        for name in ("title","lead"):
            raw=encode([e[:2] if name=="title" else e for e in entries])
            maps[name]=sha(raw);put(out/"blind"/id_/(name+".json"),raw)
        case={"id":id_,"question":q,"maps":maps};cases.append(case)
        public.append({"caseId":id_,"questionSha256":sha(q.encode()),"sourceSha256":keys,"maps":maps})
        catalogue[id_]={t:(i,len(ss)) for i,(t,ss) in enumerate(docs)}
    put(out/"blind"/"cases.json",encode(cases))
    labels={}
    for batch in source.iter_batches(batch_size=128,columns=["id","supporting_facts"]):
        for row in batch.to_pylist():
            id_=row["id"]
            if id_ not in catalogue:continue
            fs=row["supporting_facts"]
            # Absent annotations remain in the denominator. Do not omit unrecoverable coordinates.
            labels[id_]=[[catalogue[id_].get(t,("absent-"+sha(t.encode()),0))[0],n] for t,n in zip(fs["title"],fs["sent_id"],strict=True)]
    require(set(labels)==set(catalogue),"missing annotations")
    put(out/"grades"/"audit.json",encode(labels))
    lock={"schema":"hswm-map-bridge-cohort/v1","protocolSha256":sha((HERE/"protocol.jsonld").read_bytes()),
          "priorCohortSha256":sha((PRIOR/"cohort.json").read_bytes()),"upstreamSha256":PROGRAM["datasetSha256"],
          "eligible":len(pool),"excludedPriorCases":len(OLD["cases"]),"excludedPriorUniqueTitles":len(old_titles),
          "blindSha256":sha(encode(cases)),"gradeSha256":sha(encode(labels)),"cases":public}
    put(out/"cohort.json",encode(lock))
    return lock


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("parquet",type=Path);p.add_argument("output",type=Path)
    a=p.parse_args();print(json.dumps({k:v for k,v in prepare(a.parquet,a.output).items() if k!="cases"},indent=2))
