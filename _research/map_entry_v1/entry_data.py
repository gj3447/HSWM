"""Construct title-disjoint film/sport cohorts from the pinned public question/context columns."""
import argparse
import json
from pathlib import Path
import re
import sys

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
BRIDGE=HERE.parent/"map_bridge_v1"
sys.path.insert(1,str(BRIDGE))
from study import OLD, encode, fold, load, put, require, selector, sha  # original registry, serialization, and ranker
from bridge import aliases, mentions, read_case, tokens

P=load(HERE/"protocol.jsonld")
BRIDGE_CASES=load(BRIDGE/"cohort.json")
NS="urn:hswm:map-entry:v1:"


def eligible(row):
    ctx=row["context"];titles=ctx["title"];texts=ctx["sentences"]
    return (len(titles)==len(set(map(fold,titles)))==len(texts)==P["candidates"] and
            all(t.strip() and "\n" not in t and sentences and sentences[0].strip() and all(isinstance(s,str) for s in sentences)
                for t,sentences in zip(titles,texts)))


def domain(question):
    if re.search(P["filmPattern"],question,re.I):return "film"
    if re.search(P["sportPattern"],question,re.I):return "sport"
    return None


def prepare(path,root):
    import pyarrow.parquet as pq
    require(sha(path.read_bytes())==P["datasetSha256"],"wrong HotpotQA revision")
    require(sha((BRIDGE/"cohort.json").read_bytes())==P["priorCohortSha256"],"prior audit revision changed")
    file=pq.ParquetFile(path); old={c["caseId"]:c for lock in (OLD,BRIDGE_CASES) for c in lock["cases"]}
    require(len(old)==216 and file.metadata.num_rows==7405,"unexpected prior cohort or original split")
    blocked=set();seen=set();previous={};pools={g:[] for g in P["domains"]}
    for batch in file.iter_batches(batch_size=128,columns=["id","question","context"]):
        for row in batch.to_pylist():
            cid=row["id"];q=row["question"];titles=set(map(fold,row["context"]["title"]))
            if cid in old:
                require(sha(q.encode())==old[cid]["questionSha256"] and eligible(row),"previous source mismatch")
                previous[cid]=row;blocked.update(titles);seen.add(fold(q));continue
            group=domain(q)
            if group and eligible(row):
                pools[group].append((sha((P["caseSalt"]+"/"+cid).encode()),titles,fold(q),row))
    require(len(previous)==216 and len(blocked)==2160,"incomplete exclusion set")
    chosen=[("train",previous[c["caseId"]]) for c in BRIDGE_CASES["cases"]]
    for g in P["domains"]:
        n=0
        for _,titles,q,row in sorted(pools[g],key=lambda r:r[0]):
            if q in seen or titles & blocked:continue
            chosen.append((g,row));blocked.update(titles);seen.add(q);n+=1
            if n==P["perDomain"]:break
        require(n==P["perDomain"],"insufficient disjoint "+g+" questions")
    root.mkdir(mode=0o700,parents=True,exist_ok=False)
    cases=[];bindings=[];coords={}
    for split,row in chosen:
        cid=row["id"];q=row["question"];ctx=row["context"]
        docs=sorted(zip(ctx["title"],ctx["sentences"],strict=True),key=lambda d:sha((cid+"/"+d[0]).encode()))
        keys=[];view=[];coords[cid]={}
        for i,(title,ss) in enumerate(docs):
            raw=encode({"title":title,"sentences":ss});digest=sha(raw);put(root/"blind"/"objects"/digest,raw)
            view.append([title,digest,ss[0]]);keys.append(digest);coords[cid][title]=i
        map_bytes=encode(view);map_pin=sha(map_bytes)
        if split=="train":require(keys==old[cid]["sourceSha256"] and map_pin==old[cid]["maps"]["lead"],"different training map")
        case={"id":cid,"question":q,"split":split,"maps":{"lead":map_pin}}
        put(root/"blind"/cid/"lead.json",map_bytes);put(root/"blind"/cid/"case.json",encode(case))
        cases.append(case);bindings.append({"caseId":cid,"split":split,"questionSha256":sha(q.encode()),"mapSha256":map_pin,"sources":keys})
    put(root/"blind"/"cases.json",encode(cases))
    # Membership and all views are fixed before opening labels.
    labels={}
    for batch in file.iter_batches(batch_size=128,columns=["id","supporting_facts"]):
        for r in batch.to_pylist():
            cid=r["id"]
            if cid in coords:
                f=r["supporting_facts"]
                labels[cid]=[[coords[cid].get(t,"absent-"+sha(t.encode())),n] for t,n in zip(f["title"],f["sent_id"],strict=True)]
    require(len(cases)==len(labels)==384,"missing label or duplicate case")
    goldpins={}
    for split in ("train","audit"):
        raw=encode({c["id"]:labels[c["id"]] for c in cases if (c["split"]=="train")==(split=="train")})
        put(root/"grades"/(split+".json"),raw);goldpins[split]=sha(raw)
    lock={"schema":"hswm-entry-cohort/v1","protocolSha256":sha((HERE/"protocol.jsonld").read_bytes()),
          "datasetSha256":P["datasetSha256"],"priorCasesExcluded":216,"priorTitlesExcluded":2160,
          "blindManifestSha256":sha(encode(cases)),"goldSha256":goldpins,"cases":bindings}
    put(root/"cohort.json",encode(lock));return lock


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("parquet",type=Path);p.add_argument("root",type=Path)
    a=p.parse_args();print(json.dumps({k:v for k,v in prepare(a.parquet,a.root).items() if k!="cases"},indent=2))
