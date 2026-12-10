"""Compact native view. The public JSON-LD retains sentence coordinates, costs and per-action traces."""
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
PIN="2b11facf84276acafb142abc2b699fb2ecbdc886fdee9abbff3708f496c5743d"
SOURCE="evidence/hswm_map_resolution_2026-12-10/"+PIN+".jsonld"
PREFIX="sym:Concept:hswm-map-resolution-"
TOP="sym:AbstractNode:hswm-map-resolution-20261210"
SCOPE="HOTPOTQA_FILM_GIVEN_TEN_EVIDENCE_RETRIEVAL"


def build():
    def sha(path):return hashlib.sha256((ROOT/path).read_bytes()).hexdigest()
    assert sha(SOURCE)==PIN
    d=json.loads((ROOT/SOURCE).read_bytes())
    nodes,relations,anchors=[],[],[]
    def node(uid,name,role,description,**props):
        nodes.append(dict(uid=uid,labels=["AbstractNode","Concept"] if uid==TOP else ["Concept"],
                          properties=dict(name=name,description=description,standard_graph_role="MAP_RES_"+role,
                                          authority_class="SECONDARY_AI",claim_boundary=SCOPE,
                                          projection_nonclaim="NO_GENERATED_ANSWER_OR_GENERAL_HSWM_EFFECT",**props)))
        return uid
    def edge(a,rel,b):
        relations.append(dict(from_uid=a,type=rel,to_uid=b,scope=SCOPE,authority_class="SECONDARY_AI",status="RECORDED"))
    node(TOP,"지도 해상도와 두 문서의 근거 회수","STUDY","영화 질문의 지도·원문 열기와 훈련 W의 독립 판정을 비교했다.",
         source_path=SOURCE,source_sha256=PIN,map_gate=d["mapGate"],w_gate=d["wGate"],model_calls=d["modelCalls"],scope=d["scope"])
    for uid,name,rel in [("sym:Concept:hswm-world-model-2026-10-26-c5","C5","MEASURES_ASPECT"),
                         ("sym:Concept:hswm-world-model-2026-10-26-c6","C6","MEASURES_ASPECT"),
                         ("sym:Concept:hswm-bhgman-son","성자","JUDGED_BY"),("sym:Concept:hswm-bhgman-spirit","성령","OBSERVED_BY")]:
        anchors.append(dict(uid=uid,name=name,required_labels=["Concept"]));edge(TOP,rel,uid)
    states={}
    def state(pin,rev):
        if pin not in states:
            states[pin]=node(PREFIX+"w-"+str(rev),"지도 선택 W r"+str(rev),"STATE","같은 계보에서 수신된 정책 내용.",
                             policy_sha256=pin,revision=rev)
        assert states[pin]==PREFIX+"w-"+str(rev)
        return states[pin]
    for u in d["updates"]:
        rev=u["nextRevision"]
        update=node(PREFIX+"update-"+str(rev),u["caseId"],"UPDATE","선택한 지도의 실제 회수 결과로 후속판을 반영했다.",
                    case_id=u["caseId"],candidate=u["arm"],reward=u["reward"],trace_sha256=u["traceSha256"],
                    feedback_sha256=u["feedbackSha256"],observation_sha256=u["observationSha256"])
        edge(update,"USED",state(u["prior"],rev-1));edge(state(u["successor"],rev),"WAS_GENERATED_BY",update)
        edge(TOP,"HAS_UPDATE",update)
    for x in d["totals"]:
        arm=x["condition"]
        cond=node(PREFIX+arm,arm,"CONDITION","동일한 64문항에서 실측한 근거 회수와 원문 읽기.",
                  condition=arm,cohort_size=x["cases"],complete_count=x["complete"],exact_count=x["exact"],
                  document_complete=x["documentComplete"],read_bytes=x["readBytes"],returned_bytes=x["returnedBytes"],macro_f1=x["macroF1"])
        edge(TOP,"HAS_CONDITION",cond)
        if arm in d["nativeStarts"]:
            start=d["nativeStarts"][arm];edge(cond,"READS_STATE",state(start["policySha256"],start["revision"]))
        for flag in (False,True):
            outcome=node(cond+("-hit" if flag else "-miss"),arm+" "+str(flag),"OUTCOME","이 조건의 문항별 주 종점을 나타내는 범주.",complete=flag)
            edge(outcome,"IN_CONDITION",cond)
    for x in d["auditCases"]:
        by={r["condition"]:r for r in x["reads"]}
        case=node(PREFIX+x["caseId"],x["caseId"],"CASE","외부 주석에 대해 두 문서와 세 문장 예산에서 채점한 평가 질문.",
                  case_id=x["caseId"],question_sha256=x["questionSha256"],gold_size=len(x["required"]),
                  learned_choice=by["learned"]["executed"],learned_trace_sha256=by["learned"]["traceSha256"])
        edge(TOP,"HAS_CASE",case)
        for arm,r in by.items():edge(case,"HAS_OUTCOME",PREFIX+arm+("-hit" if r["complete"] else "-miss"))
    for c in d["contrasts"]:
        t,ctrl=c["treatment"],c["control"]
        pair=node(PREFIX+t+"-vs-"+ctrl,t+" vs "+ctrl,"CONTRAST","같은 문항에서 한 쪽만 전체 근거를 찾은 대조.",
                  treatment=t,control=ctrl)
        edge(TOP,"HAS_CONTRAST",pair);edge(pair,"HAS_CONTROL",PREFIX+ctrl);edge(pair,"HAS_TREATMENT",PREFIX+t)
    paths=[SOURCE,*["_research/map_resolution_v1/"+n for n in ("protocol.jsonld","cohort.json","retrieval.py","policy.mjs","run.py","grade.py")]]
    return dict(schema_version="hswm-map-resolution/v1",bundle_uid=TOP,status="COMPLETED_BOUNDED_RETRIEVAL",
                nonclaim="NO_FINAL_ANSWER_EFFICACY",source_accessed_on="2026-12-10",
                artifact_bindings=[dict(path=p,sha256=sha(p)) for p in paths],
                expected_counts=dict(nodes=len(nodes),anchors=len(anchors),relations=len(relations)),nodes=nodes,relations=relations,anchors=anchors)


if __name__=="__main__":print(json.dumps(build(),ensure_ascii=False,indent=2))
