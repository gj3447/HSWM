"""Gold-blind map construction and retrieval for the pinned HotpotQA film cohort."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import unicodedata

HERE = Path(__file__).resolve().parent
PROTOCOL = json.loads((HERE / "protocol.jsonld").read_bytes())
SELECTOR = HERE.parent / "completion_evidence_learning_v1/source_return_selection.py"


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def put(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as out:
        out.write(raw)


def require(ok, why):
    if not ok:
        raise ValueError(why)


def selector():
    require(sha(SELECTOR.read_bytes()) == PROTOCOL["selectorSha256"], "HSWM BM25 differs from registered source")
    spec = importlib.util.spec_from_file_location("hswm_source_return", SELECTOR)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.select_indices


def partition(parquet, root):
    import pyarrow.parquet as pq
    require(parquet.stat().st_size == PROTOCOL["datasetBytes"] and sha(parquet.read_bytes()) == PROTOCOL["sha256"], "dataset digest")
    source = pq.ParquetFile(parquet)
    require(source.metadata.num_rows == PROTOCOL["sourceRows"], "row count")
    pool, chosen, seen_titles, seen_questions = [], [], set(), set()
    scanned = 0
    for batch in source.iter_batches(batch_size=128,columns=["id","question","context"]):
        for row in batch.to_pylist():
            scanned += 1
            q, ctx = row["question"], row["context"]
            if not re.search(PROTOCOL["questionPattern"],q,re.I):
                continue
            names, texts = ctx["title"],ctx["sentences"]
            folded = {unicodedata.normalize("NFC",n).casefold() for n in names}
            if len(folded) != PROTOCOL["documents"] or len(names) != len(folded) or len(texts) != len(names):
                continue
            if not all(n.strip() and ss and ss[0].strip() and all(isinstance(s,str) for s in ss) for n,ss in zip(names,texts)):
                continue
            pool.append((sha((PROTOCOL["caseOrderSalt"]+"/"+row["id"]).encode()),row,folded))
    require(scanned == PROTOCOL["sourceRows"] and len({r["id"] for _,r,_ in pool}) == len(pool),"incomplete or duplicate cohort")
    for _,row,folded in sorted(pool,key=lambda it:it[0]):
        question_key = unicodedata.normalize("NFC",row["question"]).casefold()
        if folded & seen_titles or question_key in seen_questions:
            continue
        seen_titles.update(folded); seen_questions.add(question_key); chosen.append(row)
        if len(chosen) == PROTOCOL["train"]+PROTOCOL["audit"]:
            break
    require(len(chosen)==PROTOCOL["train"]+PROTOCOL["audit"],"too few eligible disjoint contexts")
    root.mkdir(mode=0o700,exist_ok=False)
    cases, published, lookup = [], [], {}
    built_source_bytes = built_map_bytes = 0
    for i,row in enumerate(chosen):
        id_, question, ctx = row["id"], row["question"], row["context"]
        require(re.fullmatch("[a-f0-9]+",id_), "unexpected ID")
        docs = []
        lookup[id_] = {}
        for title, sentences in zip(ctx["title"],ctx["sentences"],strict=True):
            raw = encode({"title":title,"sentences":sentences})
            key = sha(raw)
            put(root/"blind"/"objects"/key,raw); built_source_bytes += len(raw)
            docs.append((title,key,sentences[0]))
            lookup[id_][title] = (key,len(sentences))
        docs.sort(key=lambda d:sha((id_+"/"+d[0]).encode()))
        maps = {}
        for arm in ["title","lead","rotated"]:
            entries = [[title,key] for title,key,lead in docs]
            if arm != "title":
                for j,entry in enumerate(entries):
                    entry.append(docs[(j+(arm=="rotated"))%len(docs)][2])
            raw = encode(entries); maps[arm] = sha(raw)
            put(root/"blind"/id_/(arm+".json"),raw); built_map_bytes += len(raw)
        case = {"id":id_,"question":question,"maps":maps,"split":"train" if i<PROTOCOL["train"] else "audit"}
        cases.append(case)
        put(root/"blind"/id_/"case.json", encode(case))
        published.append({"caseId":id_,"split":case["split"],"questionSha256":sha(question.encode()),"maps":maps,
                          "sourceSha256":[d[1] for d in docs]})
    put(root/"blind"/"cases.json",encode(cases))
    # This second pass opens the external labels only after cohort, document order, and all maps are fixed.
    labels = {}
    for batch in source.iter_batches(batch_size=256,columns=["id","supporting_facts"]):
        for row in batch.to_pylist():
            id_ = row["id"]
            if id_ not in lookup:
                continue
            facts = row["supporting_facts"]
            labels[id_] = []
            for title, ordinal in zip(facts["title"],facts["sent_id"],strict=True):
                key, _ = lookup[id_].get(title,("absent-"+sha(title.encode()),0))
                labels[id_].append([key,ordinal])
    require(len(labels)==len(cases),"missing selected labels")
    for split in ("train","audit"):
        put(root/"grades"/(split+".json"), encode({c["id"]:labels[c["id"]] for c in cases if c["split"]==split}))
    lock={"datasetSha256":PROTOCOL["sha256"],"protocolSha256":sha((HERE/"protocol.jsonld").read_bytes()),
          "eligibleBeforeDisjointFilter":len(pool),"constructedSourceBytes":built_source_bytes,"constructedMapBytes":built_map_bytes,
          "blindManifestSha256":sha((root/"blind"/"cases.json").read_bytes()),
          "goldSha256":{s:sha((root/"grades"/(s+".json")).read_bytes()) for s in ("train","audit")},"cases":published}
    put(root/"cohort.json",encode(lock))
    return lock


def retrieve(blind, case, arm, rank, prior_bytes=0):
    require(arm in PROTOCOL["arms"] and 0 <= prior_bytes <= PROTOCOL["maximumReadBytes"], "arm or prior bytes")
    map_arm = "title" if arm == "full" else arm
    map_path = blind/case["id"]/(map_arm+".json")
    limit = PROTOCOL["maximumReadBytes"]
    map_size=source_bytes=0
    opened, picks, refs = [], [], []
    def result(status):
        return dict(caseId=case["id"],arm=arm,status=status,mapSha256=case["maps"][map_arm],mapBytes=map_size,
                    sourceBytes=source_bytes,priorBytes=prior_bytes,totalReadBytes=prior_bytes+map_size+source_bytes,
                    opened=opened,shortlist=picks,returned=refs,
                    returnedTextBytes=sum(len(text.encode()) for text in output))
    output = []
    if prior_bytes + map_path.stat().st_size > limit:
        return result("BYTE_LIMIT")
    raw=map_path.read_bytes(); map_size=len(raw)
    require(sha(raw)==case["maps"][map_arm],"map revision differs")
    entries=json.loads(raw)
    texts = {}
    def read(index):
        nonlocal source_bytes
        title, key = entries[index][:2]
        file=blind/"objects"/key
        if prior_bytes+map_size+source_bytes+file.stat().st_size > limit:
            return False
        raw=file.read_bytes();source_bytes+=len(raw)
        require(sha(raw)==key,"source revision differs")
        doc=json.loads(raw)
        require(title==doc["title"],"map returns another source")
        texts[index]=doc["sentences"];opened.append(key)
        return True
    if arm=="full":
        for j in range(len(entries)):
            if not read(j):return result("BYTE_LIMIT")
        view=[e[0]+"\n"+" ".join(texts[j]) for j,e in enumerate(entries)]
    else:
        view=[e[0] if arm=="title" else e[0]+"\n"+e[2] for e in entries]
    indices=rank(case["question"],"",view,PROTOCOL["openBudget"])["source_only"]
    picks.extend(entries[j][1] for j in indices)
    for j in indices:
        if j not in texts and not read(j):return result("BYTE_LIMIT")
    pool=[(j,n,s) for j in indices for n,s in enumerate(texts[j])]
    final=rank(case["question"],"",[entries[j][0]+"\n"+s for j,n,s in pool],PROTOCOL["sentenceBudget"])["source_only"]
    for k in final:
        j,n,s=pool[k];refs.append([entries[j][1],n]);output.append(s)
    return result("RETURNED")


def score(result, gold):
    need={tuple(r) for r in gold}
    got={tuple(r) for r in result["returned"]}
    common=len(need & got)
    return {"complete":bool(need) and need<=got,"exact":bool(need) and need==got,
            "documentComplete":bool(need) and {s for s,n in need}<=set(result["shortlist"]) & set(result["opened"]),
            "f1":2*common/(len(need)+len(got)) if need or got else 0.0,"goldSize":len(need)}


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest="command",required=True)
    init=sub.add_parser("prepare");init.add_argument("parquet",type=Path);init.add_argument("root",type=Path)
    single=sub.add_parser("read");single.add_argument("blind",type=Path);single.add_argument("case");single.add_argument("arm")
    single.add_argument("--prior-bytes",type=int,default=0)
    args=p.parse_args()
    if args.command=="prepare":
        lock=partition(args.parquet,args.root)
        print(json.dumps({k:v for k,v in lock.items() if k!="cases"}))
    else:
        require(re.fullmatch("[a-f0-9]+",args.case), "invalid case ID")
        case=load(args.blind/args.case/"case.json")
        require(case["id"]==args.case,"wrong case file")
        print(json.dumps(retrieve(args.blind,case,args.arm,selector(),args.prior_bytes),separators=(",",":")))
