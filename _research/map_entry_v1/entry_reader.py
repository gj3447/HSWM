"""Promote a question-bound first document; use the pinned prior consumer for all actual opens and citations."""
import argparse
import json
from pathlib import Path
import re
import sys
from entry_data import P, aliases, load, mentions, read_case, require, selector, sha, tokens


def view(question,titles,ranking):
    require(len(titles)==P["candidates"] and sorted(ranking)==list(range(len(titles))),"bad title map or ranking")
    entries=[[title] for title in titles]
    names=aliases(entries)
    full={key:i for key,i in names.items() if key==tuple(w for w,_,_ in tokens(titles[i]))}
    hits=mentions([question],names,-1)
    full_hits=mentions([question],full,-1)
    def proposal(witnesses,rotate=False):
        index={w["mentioned"]:w for w in witnesses};base=ranking[0]
        if not index:return {"first":base,"reason":"NO_NAMED_CANDIDATE","witness":None}
        if base in index:return {"first":base,"reason":"FIRST_ALREADY_NAMED","witness":index[base]}
        targets={((i+1)%len(titles) if rotate else i):w for i,w in index.items()}
        chosen=next(i for i in ranking if i in targets)
        return {"first":chosen,"reason":"NAMED","witness":targets[chosen]}
    named=proposal(hits)
    changed=named["first"]!=ranking[0]
    witness=named["witness"]
    size=len(tokens(question.encode()[witness["startByte"]:witness["endByte"]].decode())) if changed else 0
    values=[1,ranking.index(named["first"])/9 if changed else 0,min(size/6,1),min(len(hits)/3,1)]
    return {"baseline":ranking[0],"opportunity":changed,"values":values,"mentions":hits,
            "actions":{"rank":{"first":ranking[0],"reason":"RANK","witness":None},"named":named,
                       "full-name":proposal(full_hits),"rotated":proposal(hits,rotate=True)}}


def inspect(blind,c,rank):
    path=blind/c["id"]/"lead.json"
    require(path.stat().st_size<=P["maximumReadBytes"],"feature map exceeds cap")
    raw=path.read_bytes();require(sha(raw)==c["maps"]["lead"],"changed feature map")
    entries=json.loads(raw)
    order=rank(c["question"],"",[title+"\n"+lead for title,key,lead in entries],len(entries))["source_only"]
    return {"caseId":c["id"],"mapSha256":c["maps"]["lead"],"questionSha256":sha(c["question"].encode()),
            "featureBytes":len(raw),**view(c["question"],[e[0] for e in entries],order)}


def lookup(blind,c,action,second,rank,prior_bytes=0,forced=None):
    require(action in P["controls"] or (action=="forced" and type(forced) is int and 0<=forced<P["candidates"]),"unknown first action")
    require(second in P["secondModes"],"unknown second action")
    first=None
    def with_first(question,summary,texts,limit):
        nonlocal first
        out=rank(question,summary,texts,limit)
        if first is not None:return out
        require(len(texts)==limit==P["candidates"] and question==c["question"] and all("\n" in s for s in texts),"unexpected first-stage inputs")
        ranks=out["source_only"]
        info=view(question,[s.split("\n",1)[0] for s in texts],ranks)
        chosen=({"first":forced,"reason":"FORCED_ENUMERATION","witness":None} if action=="forced" else info["actions"][action])
        i=chosen["first"]
        first={"action":action,"baseline":ranks[0],"opportunity":info["opportunity"],"values":info["values"],**chosen}
        return {**out,"source_only":[i,*[j for j in ranks if j!=i]]}
    r=read_case(blind,c,"lead",second,with_first,feature_bytes=prior_bytes)
    if first is not None:require(r["first"]==first["first"],"first document was not selected by the policy")
    return {"caseId":c["id"],"firstDecision":first,**r}


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("op",choices=("features","read","serve"))
    p.add_argument("blind",type=Path);p.add_argument("case",nargs="?");p.add_argument("action",nargs="?",choices=("rank","named"))
    p.add_argument("--feature-bytes",type=int,default=0)
    a=p.parse_args(); rank=selector()
    def handle(op,cid,action=None,prior=0):
        require(isinstance(cid,str) and re.fullmatch("[a-f0-9]+",cid),"bad case ID")
        c=load(a.blind/cid/"case.json");require(c["id"]==cid,"wrong local case")
        if op=="features":return inspect(a.blind,c,rank)
        require(op=="read" and action in P["policyArms"],"unsupported policy action")
        return lookup(a.blind,c,action,"body-cue",rank,prior)
    if a.op=="serve":
        for line in sys.stdin:
            cmd=json.loads(line)
            result=handle(cmd["op"],cmd["caseId"],cmd.get("action"),cmd.get("featureBytes",0))
            print(json.dumps(result,ensure_ascii=False,separators=(",",":")),flush=True)
    else:
        print(json.dumps(handle(a.op,a.case,a.action,a.feature_bytes),ensure_ascii=False,separators=(",",":")))
