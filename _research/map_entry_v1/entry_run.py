"""Run dynamic lookups and native learning in isolated branches, then seal streams before opening audit annotation."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from entry_data import HERE, ROOT, P, encode, load, put, require, selector, sha
from entry_reader import lookup


def pins():
    paths=[HERE/name for name in ("entry_data.py","entry_reader.py","policy.mjs","entry_run.py","protocol.jsonld","PROTOCOL.md")]
    paths.extend(ROOT/p for p in ["_research/map_bridge_v1/bridge.py","_research/map_bridge_v1/study.py",
                                  "_research/map_resolution_v1/retrieval.py","_research/completion_evidence_learning_v1/source_return_selection.py"])
    paths.extend(ROOT/"src/hswm/effect-runtime/dist"/n for n in ("semantic-context-domain.js","semantic-context-activation-domain.js",
        "semantic-context-activation-runtime.js","semantic-context-loop-runtime.js","semantic-context-read-session.js"))
    return {str(p.relative_to(ROOT)):sha(p.read_bytes()) for p in paths}


def run(data,out):
    init_pins=pins();lock=load(HERE/"cohort.json");blind=data/"blind"
    require(load(data/"cohort.json")==lock and sha((blind/"cases.json").read_bytes())==lock["blindManifestSha256"] and
            sha((HERE/"protocol.jsonld").read_bytes())==lock["protocolSha256"],"unregistered data or protocol")
    cases=load(blind/"cases.json");audit=[c for c in cases if c["split"]!="train"];rank=selector()
    out.mkdir(mode=0o700,parents=True,exist_ok=False)
    fixed=[]
    for case in audit:
        require(load(blind/case["id"]/"case.json")==case,"per-case input mismatch")
        for mode in P["secondModes"]:
            for action in P["controls"]:
                fixed.append({"condition":action+"-"+mode,"secondMode":mode,**lookup(blind,case,action,mode,rank)})
    put(out/"fixed.json",encode(fixed))
    del fixed
    files=["fixed.json"];witnesses=[]
    def native(phase,branch,store):
        args=["node",HERE/"policy.mjs",phase,branch,store,blind]
        if phase=="train":args.append(data/"grades/train.json")
        child=subprocess.Popen(args,stdout=subprocess.PIPE)
        try:raw,_=child.communicate(timeout=1000)
        except subprocess.TimeoutExpired:
            child.kill();child.communicate();raise
        require(child.returncode==0,"native "+phase+"/"+branch+" failed")
        record=json.loads(raw)
        if phase!="init":
            require(record["pid"]==child.pid and record["parent"]==os.getpid(),"worker identity differs")
            witnesses.append(child.pid)
        name=branch+"-"+phase+".json";put(out/name,raw);files.append(name)
        return record
    with tempfile.TemporaryDirectory() as tmp:
        template=Path(tmp)/"template";native("init","initial",template)
        start=None
        for branch in P["wConditions"]:
            with tempfile.TemporaryDirectory(dir=tmp) as local:
                store=Path(local)/"store";subprocess.run(["cp","-a","--",template,store],check=True)
                if branch!="initial":
                    fit=native("train",branch,store)
                    require(fit["start"]==start and fit["end"]["revision"]==P["trainOpportunities"],"wrong training parent or incomplete native admissions")
                result=native("audit",branch,store)
                if branch=="initial":start=result["start"]
                else:require(result["start"]==fit["end"],"next process did not use admitted W")
                require(result["start"]==result["end"] and len(result["rows"])==len(audit),"audit wrote W or lost a case")
                # A single archive preserves the native journal's slot-to-object hardlinks on the storage volume.
                with tarfile.open(out/(branch+".tar"),"x") as archive:archive.add(store,arcname="store")
    require(len(set(witnesses))==len(witnesses)==5,"missing fresh native worker")
    main_pins={name:sha((out/name).read_bytes()) for name in files}
    put(out/"primary-seal.json",encode(main_pins))
    # Ten physically executed alternatives per question. None supplies training feedback.
    branches=[]
    for case in audit:
        for i in range(P["candidates"]):
            branches.append(lookup(blind,case,"forced","body-cue",rank,forced=i))
    put(out/"enumeration.json",encode(branches));files+=["primary-seal.json","enumeration.json"]
    require(init_pins==pins(),"execution implementation drift")
    put(out/"sealed.json",encode({"protocolSha256":lock["protocolSha256"],"cohortSha256":sha((HERE/"cohort.json").read_bytes()),
        "implementation":init_pins,"files":{name:sha((out/name).read_bytes()) for name in files},
        "node":subprocess.check_output(["node","--version"],text=True).strip(),"python":sys.version.split()[0]}))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("data",type=Path);p.add_argument("out",type=Path)
    a=p.parse_args();run(a.data.resolve(),a.out.resolve())
