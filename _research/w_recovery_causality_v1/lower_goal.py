"""Train the historical coalition workers, then vary the parse goal at their actual input boundary."""
import argparse
import io
import json
import os
from pathlib import Path
import re
import sys
import subprocess
import tarfile
from urllib.request import urlopen

from goal_conditioning import IMPORTS
from export_feature_data import CONTEXT, DIR, FIXED, HERE, TEST262, dumps, digest, need, pinned
from syntax_goal import evaluate
from syntax_adaptation_data import check_bytes

REV = "688712703fce15a7030d4caffb7d663617d4d2ac"
PROTO = "c8c6786c3ad6715d5148becb4084fa9fa453223cd506a72eb47de16231eb4a49"
RETURNS = "389bab481d473c95f1dfbcbd78c9f1c17379e23561072cc184cd045f371cbaa6"
PREVIOUS = "e6a88583a17b9bf5127189aaf4ea732dedc6e3e4c96bc473cdefaf8ff687f100"
TEST = Path("tests/effect-runtime/semantic-context-topology.test.ts")
TEST_SHA = "6ca1478601e66036d1787f542a0fb97167aa79834c52d552b9ade85cbc956d67"
PKG = Path("src/hswm/effect-runtime")
ROOT = HERE.parents[1]
GOALS = ("commonjs","module")
BRANCHES = ("bias","contextual")
MODES = ("assigned","requested")
NS = "urn:hswm:lower-goal:v1:"


def source(row,cache,fetch):
    allowed=r"test/language/(?:module-code|statements/(?:function|return))/[a-zA-Z0-9_.-]+\.js"
    need(re.fullmatch(allowed,row["path"]) and re.fullmatch("[a-f0-9]{64}",row["sha"]) and 0<row["size"]<=8192,"Unexpected source")
    local=cache/row["sha"]
    if local.exists():
        raw=local.read_bytes()
    else:
        need(fetch,"Missing pinned public source "+row["path"])
        with urlopen(f"https://raw.githubusercontent.com/tc39/test262/{TEST262}/{row['path']}",timeout=20) as r:
            raw=r.read(8193)
        check_bytes(raw,row["sha"],row["size"],row["blob"]);local.write_bytes(raw)
    check_bytes(raw,row["sha"],row["size"],row["blob"])
    return raw


def inputs(cache,fetch):
    cache.mkdir(parents=True,exist_ok=True)
    need(digest((HERE/"lower-goal-protocol.md").read_bytes())==PROTO,"Protocol drift")
    old=pinned(DIR/(PREVIOUS+".jsonld"),PREVIOUS)
    forbidden={i["sha"] for i in old["inputs"]}
    rows=[]
    for group,pin,goal in (("import",IMPORTS,"commonjs"),("return",RETURNS,"module")):
        inv=pinned(DIR/(pin+".json"),pin)
        need(inv["test262"]==TEST262 and [r["recording"] for r in inv["rows"]].count(CONTEXT)==6 and
             [r["recording"] for r in inv["rows"]].count(FIXED)==4 and len(inv["rows"])==10,"Incomplete original recording")
        for row in inv["rows"]:
            if group=="return":need(row["assignedGoal"]==goal and row["sha"] not in forbidden,"Return group overlaps earlier work")
            rows.append({**row,"group":group,"goal":goal})
    need(len({r["sha"] for r in rows})==20,"Overlapping cohorts")
    return rows,{r["sha"]:source(r,cache,fetch) for r in rows}


def prepare_engine(engine):
    paths=[PKG/name for name in ("src","bin/hswm-activation","tsconfig.json","tsconfig.build.json","vitest.config.ts",
                                "package.json","package-lock.json")]+[TEST,TEST.parent/"semantic-context-fixture.ts",Path("_research/cross_layer_map_v1")]
    snapshot=subprocess.check_output(["git","-C",ROOT,"archive","--format=tar",REV,"--",*paths])
    engine.mkdir()
    with tarfile.open(fileobj=io.BytesIO(snapshot)) as tar:tar.extractall(engine,filter="data")
    pkg=engine/PKG
    lock=json.loads((pkg/"package-lock.json").read_bytes())["packages"]
    current=json.loads((ROOT/PKG/"package-lock.json").read_bytes())["packages"]
    need({k:v for k,v in lock.items() if k}=={k:v for k,v in current.items() if k},"Historical dependency pins differ")
    linked=pkg/"node_modules";linked.mkdir()
    for dep in (ROOT/PKG/"node_modules").iterdir():
        if not dep.name.startswith(".") or dep.name==".bin":
            (linked/dep.name).symlink_to(dep.resolve(),target_is_directory=dep.is_dir())
    for name in ("effect","typescript","vitest"):
        need(json.loads((linked/name/"package.json").read_bytes())["version"]==lock["node_modules/"+name]["version"],"Installed dependency drift")
    config=pkg/"probe.tsconfig.json"
    config.write_text(json.dumps({"extends":"./tsconfig.build.json","compilerOptions":{"declaration":False,"declarationMap":False},
                                 "include":["src/semantic-context-activation-process.ts"]}))
    subprocess.run([linked/".bin/tsc","-p",config],cwd=pkg,check=True,timeout=120)
    test=engine/TEST; original=test.read_bytes();need(digest(original)==TEST_SHA,"Unexpected historical harness")
    content=original.decode()
    # Only retain the journals after original training and add content addresses to the readback.
    anchor="    if (contextual) {\n      if (scaledUpper) {"
    reporter="      traceSha256:run.trace.traceContent.sha256,bodyBytes,independentRuleRuns,lowerInputBytes,processId:process.pid,"
    budget='process.env["HSWM_COALITION_FRESH_MANIFEST"] ? 280000 : 120000'
    for mark in (anchor,reporter,budget):need(content.count(mark)==1,"Historical measurement boundary changed")
    overlay=(HERE/"lower-goal-capture.inc.ts").read_text()
    content=content.replace(anchor,overlay+"\n"+anchor)
    content=content.replace(reporter,reporter+"""
      policySha256:atom.content.sha256,planSha256:plan.planSha256,requestSha256:run.trace.requestContent.sha256,
      responseSha256:run.trace.responseContent.sha256,wireRequest:run.trace.transport.request.sha256,
      wireResponse:run.trace.transport.response.sha256,selectionSha256:run.trace.selectionSha256,""")
    content=content.replace(budget,'process.env["HSWM_LOWER_GOAL_OUT"] ? 900000 : ('+budget+')')
    test.write_text(content)
    return pkg,{"baseHarness":TEST_SHA,"instrumentedHarness":digest(test.read_bytes()),"capture":digest(overlay.encode()),
                "dependencyLock":digest((pkg/"package-lock.json").read_bytes())}


def run(output,cache,fetch):
    need(not output.exists(),"Use a new output directory")
    output.mkdir(mode=0o700)
    rows,raw=inputs(cache,fetch)
    source_dir=output/"sources";source_dir.mkdir()
    cases=[]
    for row in rows:
        (source_dir/(row["sha"]+".js")).write_bytes(raw[row["sha"]])
        cases.append(dict(sourceSha256=row["sha"],gitBlobSha1=row["blob"],bytes=row["size"],path=row["path"],
                          group="cjs-import" if row["group"]=="import" else "esm-return",goal="CJS" if row["goal"]=="commonjs" else "ESM"))
    manifest=dumps(dict(contract="hswm-coalition-test262-holdout/v1",cases=cases))
    (source_dir/"manifest.json").write_bytes(manifest)
    pkg,source_pins=prepare_engine(output/"engine")
    handoff=output/"handoff";handoff.mkdir()
    env={**os.environ,"HSWM_COALITION_COMPARE_CONTEXT":"1","HSWM_COALITION_SCALED_UPPER":"0",
         "HSWM_COALITION_FRESH_MANIFEST":str(source_dir/"manifest.json"),"HSWM_COALITION_FRESH_SHA256":digest(manifest),
         "HSWM_LOWER_GOAL_OUT":str(handoff),"TMPDIR":str(output)}
    subprocess.run([pkg/"node_modules/.bin/vitest","run","../../../"+str(TEST),"-t","learns the stronger two-rule coalition",
                    "--maxWorkers=1","--no-file-parallelism","--cache=false"],check=True,cwd=pkg,env=env,timeout=1000,stdout=sys.stderr)
    subprocess.run(["node",HERE/"lower-goal-probe.mjs",handoff,source_dir,pkg],check=True,cwd=ROOT,timeout=1600)
    from lower_goal_results import assemble
    return assemble(rows,raw,handoff,source_pins,pkg)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output",type=Path,required=True)
    p.add_argument("--cache",type=Path,required=True)
    p.add_argument("--fetch",action="store_true")
    a=p.parse_args()
    print(dumps(run(a.output.resolve(),a.cache.resolve(),a.fetch)).decode(),end="")
