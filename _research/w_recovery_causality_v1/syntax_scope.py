"""Reopen measured lower policies and actually execute lexical, node-only and scope-aware conditions."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile

from lower_goal import BRANCHES, DIR, GOALS, HERE, PREVIOUS, ROOT, digest, dumps, inputs, need, pinned, prepare_engine, source
from lower_goal_bundle import PIN as LOWER_PIN
from syntax_goal import evaluate
from syntax_adaptation_data import TEST262

FRESH="f22e69022e8f65919026fdb9a5d240735029bf700d8cac7b941a417f987ccb03"
PROTOCOL="3569b862e5f6c82b05cc714944b9d9eaef5c271d4515fd592bbc906d1945d488"
ARCHIVE="59e262ae0ee57cdc9b71e58a47270b41c8962e5c065ef719dc9b22724a04f9c7"
REPORT="cd09e9f8cd93d0e3099e84c9ef388b216901d5605788975a7516f7b247945e89"
MODES=("requested","nodes","scoped")
NS="urn:hswm:syntax-scope:v1:"


def population(cache,fetch):
    old,raw=inputs(cache,fetch)
    original=pinned(DIR/(LOWER_PIN+".jsonld"),LOWER_PIN)
    old_upper=pinned(DIR/(PREVIOUS+".jsonld"),PREVIOUS)
    excluded={c["sha"] for c in old_upper["inputs"]+original["training"]+original["inputs"]}
    packet=pinned(DIR/(FRESH+".json"),FRESH)
    need(digest((HERE/"syntax-scope-protocol.md").read_bytes())==PROTOCOL==packet["protocol"] and
         packet["sourceReport"]==REPORT and packet["revision"]==TEST262 and packet["repository"]=="tc39/test262","Wrong protocol or cohort")
    fresh=[]
    for r in packet["rows"]:
        need(r["sha"] not in excluded,"New evaluation overlaps prior sources")
        excluded.add(r["sha"]);raw[r["sha"]]=source(r,cache,fetch)
        fresh.append(dict(sha=r["sha"],path=r["path"],group=r["group"],assigned=r["goal"],previous=False,
                          recordedExit=r["historicalExit"],blob=r["blob"],size=r["size"]))
    need(len(fresh)==12 and sum(r["group"]=="import" for r in fresh)==6 and len(raw)==32,"Incomplete evaluation")
    return original,[dict(sha=r["sha"],path=r["path"],group=r["group"],assigned=r["goal"],previous=True,
                     recordedExit=r["recordedExit"],blob=r["blob"],size=r["size"]) for r in old]+fresh,raw


def evaluate_study(output,cache,fetch,archive,rebuilt):
    output.mkdir(mode=0o700,exist_ok=False)
    original,rows,raw=population(cache,fetch)
    src=output/"sources";src.mkdir();reports=output/"reports";reports.mkdir()
    for r in rows:(src/(r["sha"]+".js")).write_bytes(raw[r["sha"]])
    (src/"manifest.json").write_bytes(dumps(dict(cases=[dict(sourceSha256=r["sha"],goal="CJS" if r["assigned"]=="commonjs" else "ESM") for r in rows])))
    if archive:
        need(digest(archive.read_bytes())==ARCHIVE,"Original lower journal archive differs")
        def immutable_member(member,destination):
            safe=tarfile.data_filter(member,destination)
            need(safe is not None and (member.isfile() or member.isdir() or member.islnk()),"Unexpected journal archive entry")
            # data_filter adds owner-write to regular files, but the native CAS requires the archived 0400 mode.
            return safe.replace(mode=member.mode & 0o755)
        with tarfile.open(archive) as tar:tar.extractall(output,filter=immutable_member)
        handoff=output/"handoff"
    else:
        # Copy the selected newly reconstructed local stores so audit evidence does not enter another study.
        from syntax_adaptation import copy_partition
        handoff=output/"handoff";copy_partition(rebuilt,handoff)
    actors=json.loads((handoff/"actors.json").read_bytes())
    script=(handoff/"lower-worker.mjs").read_bytes()
    need(digest(script)==actors["workerSha256"]==original["workerSha256"],"Lower interpreter differs")
    for b in BRANCHES:
        child=actors["lower"][b]; expected=original["policies"][b]
        need(child["directory"]==("." if b=="bias" else "coalition-reward-controls"),"Unexpected journal directory")
        need(child["policyKey"]==expected["policyKey"] and child["owner"]==expected["owner"],"Changed policy identity")
        if archive:need(child["head"]==expected["head"] and child["evidenceSha256"]==expected["evidenceSha256"],"Historical W differs")
    pkg,history=prepare_engine(output/"engine")
    need(all(digest((pkg/"dist"/(name+".js")).read_bytes())==pin for name,pin in original["nativePins"].items()),"Native kernel build differs")
    subprocess.run(["node",HERE/"lower-goal-probe.mjs",handoff,src,pkg,"structural",reports],check=True,cwd=ROOT,timeout=2800)
    from syntax_scope_results import assemble
    return assemble(original,rows,raw,handoff,reports,history,archive is not None)


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output",type=Path,required=True);cli.add_argument("--cache",type=Path,required=True);cli.add_argument("--fetch",action="store_true")
    group=cli.add_mutually_exclusive_group(required=True)
    group.add_argument("--archive",type=Path,help="digest-pinned original lower archive")
    group.add_argument("--rebuilt",type=Path,help="handoff from a new run of lower_goal.py; new journal IDs are recorded")
    a=cli.parse_args();print(dumps(evaluate_study(a.output.resolve(),a.cache.resolve(),a.fetch,a.archive,a.rebuilt)).decode(),end="")
