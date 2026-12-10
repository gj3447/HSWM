"""Follow a title mention only after opening and validating its source. Never consult evaluation labels."""
import re
import unicodedata
from study import PROGRAM, encode, require, sha

WORD=re.compile(r"[^\W_]+",re.UNICODE)
PAREN=re.compile(r"\s*\([^()]*\)\s*$")


def tokens(text):
    return [(unicodedata.normalize("NFC",m.group().casefold()),m.start(),m.end()) for m in WORD.finditer(text)]


def aliases(entries):
    owners={}
    for i,(title,*_) in enumerate(entries):
        for spelling in (title,PAREN.sub("",title)):
            words=tuple(w for w,_,_ in tokens(spelling))
            if not words or (len(words)==1 and (len(words[0])<PROGRAM["minimumSingleTokenChars"] or words[0] in PROGRAM["singleTokenExclusions"])):
                continue
            owners.setdefault(words,set()).add(i)
    return {words:next(iter(ids)) for words,ids in owners.items() if len(ids)==1}


def mentions(sentences,names,exclude):
    """For each target keep the earliest sentence/start, then the longest valid mention."""
    found={}
    for ordinal,sentence in enumerate(sentences):
        stream=tokens(sentence); words=tuple(w for w,_,_ in stream)
        for alias,doc in names.items():
            if doc==exclude:continue
            for start in range(len(words)-len(alias)+1):
                if words[start:start+len(alias)]!=alias:continue
                lo,hi=stream[start][1],stream[start+len(alias)-1][2]
                if doc in found and found[doc][0] <= (ordinal,lo,-len(alias)):continue
                fragment=sentence[lo:hi].encode()
                begin=len(sentence[:lo].encode())
                found[doc]=((ordinal,lo,-len(alias)),{"mentioned":doc,"sentence":ordinal,
                            "startByte":begin,"endByte":begin+len(fragment),"fragmentSha256":sha(fragment)})
    return [found[i][1] for i in sorted(found)]


def second_source(mode,entries,ranking,question,first_sentences):
    require(mode in PROGRAM["cueModes"] and sorted(ranking)==list(range(len(entries))),"invalid reader input")
    first,baseline=ranking[:2]
    result={"baselineSecond":baseline,"second":baseline,"reason":"STATIC","matches":[],"witness":None}
    if mode=="static":return result
    names=aliases(entries)
    if any(m["mentioned"]==baseline for m in mentions([question],names,first)):
        result["reason"]="QUESTION_NAMES_BASELINE"
        return result
    seen=mentions(first_sentences[:1] if mode=="lead-cue" else first_sentences,names,first)
    remaining=[i for i in range(len(entries)) if i!=first]
    for m in seen:
        i=m["mentioned"]
        m["target"]=remaining[(remaining.index(i)+1)%len(remaining)] if mode=="rotated-cue" else i
    result["matches"]=seen
    if not seen:
        result["reason"]="NO_MENTION"
        return result
    by_target={m["target"]:m for m in seen}
    target=next(i for i in ranking if i in by_target)
    result.update(second=target,reason="MENTION",witness=by_target[target])
    return result


def read_case(blind,case,resolution,mode,rank,feature_bytes=0):
    require(resolution in ("title","lead") and 0<=feature_bytes<=PROGRAM["maximumReadBytes"], "invalid map choice or feature cost")
    id_=case["id"];path=blind/id_/(resolution+".json")
    map_bytes=source_bytes=0; opened=[]; returned=[]; returned_bytes=0;decision=None;first=None
    def record(status):
        return {"status":status,"map":resolution,"mapSha256":case["maps"][resolution],"first":first,"decision":decision,
                "opened":opened,"references":returned,"featureBytes":feature_bytes,"mapBytes":map_bytes,"sourceBytes":source_bytes,
                "readBytes":map_bytes+source_bytes+feature_bytes,"returnedBytes":returned_bytes}
    import json
    limit=PROGRAM["maximumReadBytes"]
    if path.stat().st_size+feature_bytes>limit:return record("BYTE_LIMIT")
    raw=path.read_bytes();map_bytes=len(raw);require(sha(raw)==case["maps"][resolution],"map digest differs")
    entries=json.loads(raw)
    require(len(entries)==10 and len({e[1] for e in entries})==10,"wrong map cardinality")
    def open_doc(i):
        nonlocal source_bytes
        title,key=entries[i][:2];p=blind/"objects"/key
        if feature_bytes+map_bytes+source_bytes+p.stat().st_size>limit:return None
        require(i not in opened and len(opened)<PROGRAM["openBudget"],"invalid or repeated source read")
        raw=p.read_bytes();source_bytes+=len(raw);require(sha(raw)==key,"opened source has changed")
        d=json.loads(raw);require(d["title"]==title,"different source title")
        if resolution=="lead":require(entries[i][2]==d["sentences"][0],"map lead differs from opened source")
        opened.append(i);return d["sentences"]
    view=[e[0] if resolution=="title" else e[0]+"\n"+e[2] for e in entries]
    ranking=rank(case["question"],"",view,len(entries))["source_only"]
    first=ranking[0]; first_sentences=open_doc(first)
    if first_sentences is None:return record("BYTE_LIMIT")
    decision=second_source(mode,entries,ranking,case["question"],first_sentences)
    second=decision["second"];second_sentences=open_doc(second)
    if second_sentences is None:return record("BYTE_LIMIT")
    pool=[(i,n,s) for i,ss in [(first,first_sentences),(second,second_sentences)] for n,s in enumerate(ss)]
    ordered=rank(case["question"],"",[entries[i][0]+"\n"+s for i,n,s in pool],PROGRAM["sentenceBudget"])["source_only"]
    for k in ordered:
        i,n,s=pool[k];returned.append({"doc":i,"sentence":n,"rank":len(returned)+1})
        returned_bytes+=len(s.encode())
    return record("RETURNED")
