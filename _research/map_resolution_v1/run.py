"""Seal all fixed and native selections before opening audit labels. Raw inputs/stores stay local."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

from retrieval import HERE, PROTOCOL, encode, load, put, require, retrieve, selector, sha


def source_pins():
    root=HERE.parents[1]
    files=[HERE/n for n in ("README.md","protocol.jsonld","retrieval.py","policy.mjs","run.py")]
    files += [root/"src/hswm/effect-runtime/dist"/n for n in ("semantic-context-domain.js","semantic-context-activation-domain.js",
              "semantic-context-activation-runtime.js","semantic-context-loop-runtime.js","semantic-context-read-session.js")]
    return {str(f.relative_to(root)):sha(f.read_bytes()) for f in files}


def run(data, out):
    pins=source_pins()
    lock = load(HERE/"cohort.json")
    require(load(data/"cohort.json") == lock and sha((HERE/"protocol.jsonld").read_bytes()) == lock["protocolSha256"], "registered cohort/plan mismatch")
    blind = data/"blind"
    require(sha((blind/"cases.json").read_bytes()) == lock["blindManifestSha256"], "blind manifest mismatch")
    out.mkdir(parents=True,exist_ok=False,mode=0o700)
    cases = load(blind/"cases.json")
    rank = selector()
    fixed = []
    for case in cases:
        if case["split"] != "audit":
            continue
        require(load(blind/case["id"]/"case.json") == case, "per-case input mismatch")
        for arm in PROTOCOL["arms"]:
            fixed.append(retrieve(blind,case,arm,rank))
    put(out/"fixed.json",encode(fixed))

    def native(phase, partition, *args):
        argv = ["node",HERE/"policy.mjs",phase,out/partition,blind,*args]
        child = subprocess.Popen(argv,stdout=subprocess.PIPE)
        try:
            raw,_ = child.communicate(timeout=1200)
        except subprocess.TimeoutExpired:
            child.kill(); child.communicate()
            raise
        require(child.returncode == 0, f"native worker failed: {phase}/{partition}")
        result = json.loads(raw)
        if phase != "init":
            require(result["pid"] == child.pid and result["parent"] == os.getpid(),"process witness mismatch")
        put(out/(partition+"-"+phase+".json"),raw)
        return result

    native("init","frozen")
    subprocess.run(["cp","-a","--",out/"frozen",out/"trained"],check=True)
    trained=native("train","trained",data/"grades/train.json")
    require(len(trained["rows"]) == PROTOCOL["train"] and trained["end"]["revision"] == PROTOCOL["train"], "training incomplete")
    frozen=native("audit","frozen")
    learned=native("audit","trained")
    require(frozen["start"] == trained["start"] and learned["start"] == trained["end"], "wrong W reopened")
    require(len({r["pid"] for r in (trained,frozen,learned)})==3, "distinct worker witness missing")
    require(all(r["start"] == r["end"] and len(r["rows"]) == PROTOCOL["audit"] for r in (frozen,learned)),"audit wrote W or lost questions")
    files=["fixed.json","trained-train.json","frozen-audit.json","trained-audit.json"]
    require(source_pins()==pins,"execution code changed during run")
    put(out/"sealed.json",encode({"implementation":pins,"node":subprocess.check_output(["node","--version"],text=True).strip(),
                                  "python":sys.version.split()[0],"protocolSha256":lock["protocolSha256"],"blindManifestSha256":lock["blindManifestSha256"],
                                  "files":{f:sha((out/f).read_bytes()) for f in files}}))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("data",type=Path);p.add_argument("output",type=Path)
    a=p.parse_args();run(a.data.resolve(),a.output.resolve())
