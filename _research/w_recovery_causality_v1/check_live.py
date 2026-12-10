"""Reconcile the published workspace results, then reject corrupted copies."""
import argparse
import copy
import hashlib
import json
import math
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
    selected = next(s for s in entry["additional_sources"] if s["id"] == "entry-selection")
    selected_bytes = (ROOT / selected["bundle"]).read_bytes()
    assert hashlib.sha256(selected_bytes).hexdigest() == selected["sha256"]
    selection_bundle = json.loads(selected_bytes)
    selected_root = next(n for n in selection_bundle["nodes"] if n["uid"] == selection_bundle["bundle_uid"])["properties"]
    raw = (ROOT / selected_root["source_path"]).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == selected_root["source_sha256"]
    replay = json.loads(raw)
    assert replay["receiptSha256"] == PINS["traversal"]
    # Post-hoc score decomposition using the archived gate's alpha and count-based radius.
    # A positive lower bound proves sufficiency for ranking on all three cases, without generating replies.
    conditions = {(c["arm"], c["mode"]): c for c in replay["conditions"]}
    trained_counts = [e["hops"][0]["operator"] for e in multi["episodes"] if e["mode"] == "TRAIN"]
    assert trained_counts == ["direct", "direct"]
    bonus_gap = 0.5 * (1 / math.sqrt(1 + trained_counts.count("chain")) - 1 / math.sqrt(1 + trained_counts.count("direct")))
    for side in ("Min", "Max"):
        assert math.isclose(conditions["trained","EXPLOIT"]["meanGap" + side] + bonus_gap,
                            conditions["trained","EXPLORE"]["scoreGap" + side], abs_tol=1e-12, rel_tol=0)
    assert conditions["frozen","EXPLOIT"]["meanGapMin"] + bonus_gap > 0
    expected_choices = {(s["caseId"], s["arm"], s["mode"]): s["candidate"] for s in replay["selections"]}
    projected = {}
    nodes = {n["uid"]: n["properties"] for n in selection_bundle["nodes"]}
    for link in selection_bundle["relations"]:
        if link["type"] == "IN_CONDITION":
            read, condition = nodes[link["from_uid"]], nodes[link["to_uid"]]
            projected[read["case_id"], condition["policy_arm"], condition["selection_mode"]] = read["candidate"]
    assert projected == expected_choices and len(projected) == len(replay["selections"]) == 12
    ids = {key[0] for key in expected_choices}
    comparisons = query("entry-selection")
    registered = {(c["controlArm"], c["controlMode"], c["treatmentArm"], c["treatmentMode"]): c for c in replay["contrasts"]}
    assert len(comparisons) == len(registered) == 4
    for row in comparisons:
        key = tuple(row[k] for k in ("controlArm", "controlMode", "treatmentArm", "treatmentMode"))
        pairs = [(projected[id, key[0], key[1]], projected[id, key[2], key[3]]) for id in ids]
        counts = (pairs.count(("direct", "chain")), pairs.count(("chain", "direct")), sum(a == b for a,b in pairs))
        fields = ("toChain","toDirect","same")
        assert int(row["paired"]) == len(ids) == 3
        assert counts == tuple(int(row[k]) for k in fields) == tuple(registered[key][k] for k in fields)
    readiness = next(s for s in entry["additional_sources"] if s["id"] == "entry-action")
    rehearsal = json.loads((ROOT / readiness["bundle"]).read_bytes())
    packet_binding = next(b for b in rehearsal["artifact_bindings"] if b["path"].startswith("evidence/"))
    packet = (ROOT / packet_binding["path"]).read_bytes()
    assert hashlib.sha256(packet).hexdigest() == packet_binding["sha256"]
    expected_groups = {}
    for run in json.loads(packet)["@graph"]:
        assert run["decision"] == "OFFLINE_NO_FRESH_PAIRED_RESULT" and run["freshModelCalls"] == 0
        for total in run["totals"]:
            episodes = [r for r in run["rows"] if r["entryMode"] == total["mode"]]
            expected_groups[run["kind"],total["mode"],run["decision"]] = (
                len(episodes),sum(len(r["reads"]) for r in episodes),total["firstMoves"],total["qualifiedAnswers"],total["appropriateAbstentions"])
    result = query("entry-action")
    assert len(result) == len(expected_groups) == 3
    assert {(r["origin"],r["mode"],r["decision"]):tuple(int(r[k]) for k in
            ("cases","visitsTotal","firstMoves","qualifiedAnswers","appropriateAbstentions")) for r in result} == expected_groups
    paths=[mp,BUNDLE,entry["document"],*entry["shapes"],*(q["path"] for q in entry["queries"]),*(b["path"] for b in bundle["artifact_bindings"])]
    for additional in entry["additional_sources"]:
        other = json.loads((ROOT/additional["bundle"]).read_bytes())
        paths.extend([additional["bundle"], *(b["path"] for b in other["artifact_bindings"])])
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
        (tmp/BUNDLE).write_bytes((ROOT/BUNDLE).read_bytes())
        for label, relation in [("다른 질문의 실모델 호출을 원 관측으로 연결","DERIVED_FROM"),
                                ("W와 탐색 모드를 동시에 바꾼 대조","HAS_TREATMENT")]:
            bad = copy.deepcopy(selection_bundle)
            if relation == "DERIVED_FROM":
                edge = next(e for e in bad["relations"] if e["type"] == relation)
                target = edge["to_uid"]
                assert "test-luma-signal" in target
                edge["to_uid"] = target.replace("test-luma-signal", "test-neri-cargo")
            else:
                edge = next(e for e in bad["relations"] if e["type"] == relation and e["from_uid"].endswith("frozen-exploit-to-trained-exploit"))
                edge["to_uid"] = edge["to_uid"].replace("trained-exploit", "trained-explore")
            edited = (json.dumps(bad, ensure_ascii=False, indent=2) + "\n").encode()
            (tmp / selected["bundle"]).write_bytes(edited)
            manifest = json.loads((ROOT/mp).read_bytes())
            catalog = next(e for e in manifest["entries"] if e["id"] == "w-live")
            next(s for s in catalog["additional_sources"] if s["id"] == "entry-selection")["sha256"] = hashlib.sha256(edited).hexdigest()
            (tmp / mp).write_text(json.dumps(manifest))
            assert not invoke(cli,tmp,"validate","w-live",status=1)["conforms"],label
            print("거부",label)
    print("원자료와 일치 · 진입 W × 선택 모드 12회, 네 짝 대조")
    print("원자료와 일치 · 대조 7개, 사례·조건 50행, 정책 갱신 2개, 후속 사용 6개")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli",type=Path,default=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace")
    check(parser.parse_args().cli.resolve())
