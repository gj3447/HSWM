"""Expose the archived control and socket-free rehearsal as engineering evidence in w-live."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACKET = "ad8c629eb423eeadc94ba1256cf8bbdbbb109c1311572e537c8473e8924d0463"
FOLDER = "_research/multihop_activation_v1"
TOP = "sym:AbstractNode:hswm-entry-action-rehearsal"
PREFIX = "sym:Concept:hswm-entry-action-rehearsal-"
SCOPE = "ENTRY_ACTION_INSTRUMENT_ONLY"
SOURCE = "evidence/hswm_live_w_2026-12-09/" + PACKET + ".jsonld"


def sha(path):
    return hashlib.sha256((ROOT/path).read_bytes()).hexdigest()


def build():
    assert sha(SOURCE) == PACKET
    reports = json.loads((ROOT/SOURCE).read_bytes())["@graph"]
    assert {r["kind"] for r in reports} == {"replay","scripted"} and len(reports)==2
    nodes, edges, anchors = [], [], {}

    def node(uid, name, role, description, **props):
        nodes.append(dict(uid=uid, labels=["AbstractNode","Concept"] if uid == TOP else ["Concept"],
                          properties=dict(name=name, description=description, standard_graph_role="ENTRY_AUDIT_"+role,
                                          authority_class="SECONDARY_AI", claim_boundary=SCOPE,
                                          projection_nonclaim="NO_FRESH_PAIRED_MODEL_EFFECT", **props)))
        return uid

    def edge(a, relation, b):
        edges.append(dict(from_uid=a,type=relation,to_uid=b,scope=SCOPE,authority_class="SECONDARY_AI",status="RECORDED"))

    def anchor(uid, name):
        anchors[uid] = dict(uid=uid, name=name, required_labels=["Concept"])
        return uid

    protocol = FOLDER + "/entry-action-protocol.jsonld"
    node(TOP,"진입 연산자 실험의 재생·순회 점검","PROGRAM","같은 r2와 질문에서 첫 선택 모드만 바꾸는 읽기 전용 순회",
         source_path=protocol,source_sha256=sha(protocol))
    for role, name, relation in (("son","성자","JUDGED_BY"),("spirit","성령","OBSERVED_BY")):
        edge(TOP,relation,anchor("sym:Concept:hswm-bhgman-"+role,name))
    for r in reports:
        kind = r["kind"]
        assert r["protocolSha256"] == sha(protocol)
        assert r["freshModelCalls"] == 0 and r["sharedPolicyWrites"] == 0 and r["decision"] == "OFFLINE_NO_FRESH_PAIRED_RESULT"
        run = node(PREFIX+kind,kind,"RUN","보관 응답 재사용" if kind=="replay" else "명시적 스크립트 응답으로 전체 순회",
                   origin=kind,fresh_model_calls=r["freshModelCalls"],response_count=r["responseCount"],decision=r["decision"],
                   native_state_sha256=r["stateSha256"],source_path=SOURCE,source_sha256=PACKET,run_iri=r["@id"])
        edge(TOP,"HAS_RUN",run)
        for row in r["rows"]:
            cid, mode = row["caseId"], row["entryMode"]
            first = row["reads"][0]
            label = cid + "-trained-" + mode.lower()
            original = anchor("sym:Concept:hswm-evidence-selection-"+label,cid+" trained "+mode)
            assert row["prov:wasDerivedFrom"]["@id"] == "urn:hswm:evidence-selection:v1:"+cid+"-trained-"+mode
            episode = node(PREFIX+kind+"-"+label,cid+" "+mode,"EPISODE","첫 지시와 순회 종료점의 실제 기록",
                           case_id=cid,entry_mode=mode,candidate=first["candidate"],policy_digest=first["policySha256"],
                           prompt_sha256=first["promptSha256"],visits=len(row["reads"]),terminal_status=row["terminalStatus"],
                           first_move=row["firstMove"] is True,answerable=row["firstMove"] is not None,qualified=row["qualified"],
                           reason=row["reason"],traversal_sha256=row["traversalSha256"])
            edge(run,"HAS_EPISODE",episode)
            edge(episode,"FROM_SELECTION",original)
    paths = [SOURCE,protocol,FOLDER+"/entry-action.mjs",FOLDER+"/entry-action-check.mjs",FOLDER+"/terminal-criteria.v1.jsonld"]
    return dict(schema_version="hswm-entry-action-rehearsal/v1",bundle_uid=TOP,status="MEASURED_OFFLINE_INSTRUMENT",
                nonclaim="NO_FRESH_PAIRED_MODEL_EFFECT",source_accessed_on="2026-12-10",
                artifact_bindings=[dict(path=p,sha256=sha(p)) for p in paths],
                expected_counts=dict(nodes=len(nodes),anchors=len(anchors),relations=len(edges)),
                anchors=list(anchors.values()),nodes=nodes,relations=edges)


if __name__ == "__main__":
    print(json.dumps(build(),ensure_ascii=False,indent=2))
