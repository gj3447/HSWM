"""Collect a complete grade-blind trial before the independent audit file is opened."""
import argparse
import copy
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
from bridge import read_case
from study import HERE, ROOT, PROGRAM, encode, load, put, require, selector, sha
from grade import linear  # independent ridge solver from the preceding study

OLD_PIN=PROGRAM["prov:wasDerivedFrom"]["@id"].removeprefix("urn:sha256:")
OLD_PACKET=ROOT/"evidence/hswm_map_resolution_2026-12-10"/(OLD_PIN+".jsonld")


def public_policies(prior):
    initial=[{"arm":a,"a":[[int(i==j) for j in range(3)] for i in range(3)],"b":[0,0,0]} for a in ("title","lead")]
    fitted=copy.deepcopy(initial)
    p=prior["nativeStarts"]["frozen"]["policySha256"]
    for i,u in enumerate(prior["updates"],1):
        require(u["prior"]==p and u["nextRevision"]==i,"broken upstream W chain")
        x=u["features"];w=next(w for w in fitted if w["arm"]==u["arm"])
        w["a"]=[[v+x[k]*x[j] for j,v in enumerate(row)] for k,row in enumerate(w["a"])]
        w["b"]=[v+x[j]*u["reward"] for j,v in enumerate(w["b"])]
        p=u["successor"]
    require(i==24 and p==prior["nativeStarts"]["learned"]["policySha256"],"wrong upstream W")
    return {"frozen":initial,"learned":fitted}


def score_w(policy,question,titles):
    words=lambda t:re.findall("[a-z0-9]+",t.lower())
    qs=words(question);q=" "+" ".join(qs)+" "
    hits=sum(bool(words(t)) and " "+" ".join(words(t))+" " in q for t in titles)
    x=[1,min(len(qs)/32,1),min(hits/2,1)]
    scores={a["arm"]:sum(v*y for v,y in zip(linear(a["a"],a["b"]),x,strict=True)) for a in policy}
    return x,scores,max(scores,key=scores.get)


def source_pins():
    files=[HERE/n for n in ("PROTOCOL.md","protocol.jsonld","study.py","bridge.py","policy-read.mjs","run.py")]
    files += [HERE.parent/"map_resolution_v1"/n for n in ("cohort.json","grade.py","retrieval.py")]
    return {str(f.relative_to(ROOT)):sha(f.read_bytes()) for f in files}


def collect(blind,output,stores):
    pins=source_pins(); lock=load(HERE/"cohort.json")
    require(sha(OLD_PACKET.read_bytes())==OLD_PIN and sha((HERE/"protocol.jsonld").read_bytes())==lock["protocolSha256"],"invalid sources")
    raw=(blind/"cases.json").read_bytes();require(sha(raw)==lock["blindSha256"],"invalid blind manifest")
    cases=json.loads(raw);output.mkdir(mode=0o700,parents=True,exist_ok=False)
    original=load(OLD_PACKET);weights=public_policies(original);paths=[]
    for name in ("frozen","learned"):
        header=original["nativeStarts"][name]
        if stores:
            with tempfile.TemporaryDirectory() as folder:
                copy_path=Path(folder)/"store"
                subprocess.run(["cp","-a","--",stores/("trained" if name=="learned" else name),copy_path],check=True)
                child=subprocess.Popen(["node",HERE/"policy-read.mjs",name,copy_path,blind],stdout=subprocess.PIPE)
                try:native_raw,_=child.communicate(timeout=600)
                except subprocess.TimeoutExpired:
                    child.kill();child.communicate();raise
                require(child.returncode==0,"native restart failed")
                report=json.loads(native_raw);require(report["pid"]==child.pid and report["parent"]==os.getpid() and report["head"]==header["head"],"wrong process or head")
        else:report={"arm":name,"origin":"PUBLIC_NUMERICAL_REPLAY","rows":[]}
        index=0
        for mode in PROGRAM["cueModes"]:
            for case in cases:
                map_raw=(blind/case["id"]/"title.json").read_bytes()
                require(sha(map_raw)==case["maps"]["title"],"title index drift")
                x,means,selected=score_w(weights[name],case["question"],[r[0] for r in json.loads(map_raw)])
                if stores:
                    r=report["rows"][index]
                    require((r["caseId"],r["cueMode"],r["policySha256"],r["selected"],r["values"],r["featureBytes"])==
                        (case["id"],mode,header["policySha256"],selected,x,len(map_raw)) and r["revision"]==header["revision"]
                        and all(math.isclose(means[s["candidate"]],s["score"],abs_tol=1e-10) and s["score"]==s["mean"] for s in r["scores"]),
                        "native and independent regenerated W disagree")
                else:
                    report["rows"].append({"caseId":case["id"],"cueMode":mode,"policySha256":header["policySha256"],"revision":header["revision"],
                        "selected":selected,"featureBytes":len(map_raw),"values":x,"scores":[{"candidate":k,"score":v,"mean":v} for k,v in means.items()]})
                index+=1
        require(len(report["rows"])==index,"extra/missing W read")
        path=name+".json";put(output/path,encode(report));paths.append(path)
    routes={p:{(r["caseId"],r["cueMode"]):r for r in load(output/(p+".json"))["rows"]} for p in ("frozen","learned")}
    rank=selector();reads=[]
    for c,locked in zip(cases,lock["cases"],strict=True):
        require(c["id"]==locked["caseId"] and c["maps"]==locked["maps"] and sha(c["question"].encode())==locked["questionSha256"],"case mismatch")
        for policy in PROGRAM["firstPolicies"]:
            for mode in PROGRAM["cueModes"]:
                r=None if policy=="fixed-lead" else routes[policy][c["id"],mode]
                actual=read_case(blind,c,r["selected"] if r else "lead",mode,rank,r["featureBytes"] if r else 0)
                reads.append({"caseId":c["id"],"policy":policy,"cueMode":mode,**actual})
    path="lookups.json";put(output/path,encode(reads));paths.append(path)
    require(source_pins()==pins,"execution code changed")
    put(output/"sealed.json",encode({"scope":"NATIVE_REOPEN" if stores else "PUBLIC_NUMERICAL_REPLAY",
        "protocolSha256":lock["protocolSha256"],"cohortSha256":sha((HERE/"cohort.json").read_bytes()),
        "files":{p:sha((output/p).read_bytes()) for p in paths},"implementation":pins}))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("blind",type=Path);p.add_argument("output",type=Path)
    group=p.add_mutually_exclusive_group(required=True)
    group.add_argument("--stores",type=Path,help="previous published run's frozen and trained partitions")
    group.add_argument("--public",action="store_true",help="independently reconstruct decision scores from the 24 published updates")
    a=p.parse_args();collect(a.blind.resolve(),a.output.resolve(),a.stores.resolve() if a.stores else None)
