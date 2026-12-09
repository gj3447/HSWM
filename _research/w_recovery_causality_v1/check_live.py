"""Reconcile the published workspace results, then reject corrupted copies."""
import argparse
import copy
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from live_bundle import BUNDLE, PINS, PREFIX, ROOT, project
from check_workspace import invoke


def check(cli):
    bundle=json.loads((ROOT/BUNDLE).read_bytes())
    assert bundle==project()
    report=invoke(cli,ROOT,"validate","w-live")
    assert report["conforms"] and report["worktreeBindingsMatch"]
    def query(name):
        return [{k:v["value"] for k,v in r.items() if v is not None}
                for r in invoke(cli,ROOT,"query","w-live",name)["result"]]
    def source(name):
        raw=(ROOT/"evidence/hswm_live_w_2026-12-09"/(PINS[name]+".json")).read_bytes()
        assert hashlib.sha256(raw).hexdigest()==PINS[name]
        return json.loads(raw)
    trial,guard,multi=(source(k) for k in ("literature","guard","traversal"))
    expected={}
    for r in trial["rows"]:
        study="literature-dev" if r["group"]=="dev" else "availability"
        expected[study,r["case"],r["arm"]]=(r["correct"],r["tokens"],PINS["literature"],"FRESH_GENERATION")
    for r in guard["rows"]:
        study="literature-dev" if r["group"]=="dev" else "availability"
        expected[study,r["case"],r["arm"]+"-guard"]=(r["after"],0,PINS["guard"],"POST_HOC_FIXED_OUTPUT")
    audit=[e for e in multi["episodes"] if e["mode"]=="AUDIT"]
    for e in audit:
        expected["multihop",e["case_id"],e["arm"]]=(e["qualified"],sum(h["tokens"] for h in e["hops"]),
                                                    PINS["traversal"],"FRESH_GENERATION")
    rows=query("cases")
    assert len(rows)==len(expected)==50
    assert {(r["study"],r["caseId"],r["arm"]):(r["correct"]=="true",int(r["tokens"]),r["receipt"],r["origin"])
            for r in rows}==expected
    effects=query("effects")
    assert len(effects)==7
    for r in effects:
        def side(arm):return {case:values[0] for (s,case,a),values in expected.items() if (s,a)==(r["study"],arm)}
        t,c=side(r["treatment"]),side(r["control"])
        assert c and t.keys()==c.keys()
        assert [int(r[k]) for k in ("paired","treatmentCorrect","controlCorrect","gained","lost")]==[
            len(c),sum(t.values()),sum(c.values()),sum(t[k] and not c[k] for k in c),sum(c[k] and not t[k] for k in c)]
    updates=query("learning")
    assert len(updates)==len(multi["updates"])==2
    assert [(r["trainingCase"],int(r["reward"]),int(r["priorRevision"]),r["priorDigest"],int(r["nextRevision"]),r["nextDigest"],r["trace"],r["outcome"]) for r in updates]==[
        (u["case_id"],u["reward"],u["prior"],u["prior_sha256"],u["successor"],u["successor_sha256"],u["trace_sha256"],u["outcome_sha256"]) for u in multi["updates"]]
    readback=query("readback")
    assert len(readback)==6
    assert {(r["caseId"],r["arm"],int(r["hop"]),r["operator"],r["action"],int(r["revision"]),r["digest"]) for r in readback}=={
        (e["case_id"],e["arm"],i,h["operator"],h["action"],h["revision"],h["policy_sha256"])
        for e in audit for i,h in enumerate(e["hops"],1)}
    mp="ontology/workspace/HSWM_WORKSPACE.v1.json"
    entry=next(e for e in json.loads((ROOT/mp).read_bytes())["entries"] if e["id"]=="w-live")
    paths=[mp,BUNDLE,entry["document"],*entry["shapes"],*(q["path"] for q in entry["queries"]),*(b["path"] for b in bundle["artifact_bindings"])]
    with tempfile.TemporaryDirectory() as folder:
        tmp=Path(folder)
        for path in paths:
            (tmp/path).parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/path,tmp/path)
        subprocess.run(["git","init","-q",tmp],check=True)
        subprocess.run(["git","-C",tmp,"add","--",*paths],check=True)
        assert invoke(cli,tmp,"validate","w-live")["conforms"]
        for name,uid,field,value in [
            ("처치·대조 뒤집기","literature-dev-decision-first-vs-original","HAS_TREATMENT","literature-dev-original"),
            ("서로 다른 짝의 응답 혼합","availability-AIS-other-decision-first-guard","USED","availability-AIS-target-decision-first"),
            ("사후 결과의 새 생성 승격","literature-dev-S21-outside-original-guard","origin","FRESH_GENERATION"),
            ("다른 정책판을 재개 입력으로 대체","hop-test-missing-trained-0","USES_STATE","policy-0"),
            ("보상 계보의 부모 판본 교체","update-1","USED","policy-0"),
        ]:
            bad=copy.deepcopy(bundle)
            if field=="origin":
                next(n for n in bad["nodes"] if n["uid"]==PREFIX+uid)["properties"][field]=value
            else:
                next(e for e in bad["relations"] if e["from_uid"]==PREFIX+uid and e["type"]==field)["to_uid"]=PREFIX+value
            (tmp/BUNDLE).write_text(json.dumps(bad))
            assert not invoke(cli,tmp,"validate","w-live",status=1)["conforms"],name
            print("거부",name)
    print("원자료와 일치 · 대조 7개, 사례·조건 50행, 정책 갱신 2개, 후속 사용 6개")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli",type=Path,default=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace")
    check(parser.parse_args().cli.resolve())
