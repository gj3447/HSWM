"""Project categorical paired outcomes and first-document witnesses; keep original sentence-level evidence in bounded parts."""
import json
from pathlib import Path
from verify import packet, summary
from study import HERE, ROOT, sha

PIN="7ed5f30e1413d10424ecb472962516129d13cde23c3dd2844bc8a9db7b045c36"
FOLDER=Path("evidence/hswm_map_bridge_2026-12-10")
SOURCE=FOLDER/(PIN+".jsonld")
TOP="sym:AbstractNode:hswm-map-bridge-20261210"
PREFIX="sym:Concept:hswm-map-bridge-"
SCOPE="HOTPOTQA_DISJOINT_FILM_SECOND_SOURCE"


def build():
    root,cases,parts,case_part=packet(ROOT/SOURCE);observed=summary(root,cases)
    nodes=[];relations=[];anchors=[]
    def node(uid,name,role,description,path=SOURCE,**props):
        nodes.append(dict(uid=uid,labels=["AbstractNode","Concept"] if uid==TOP else ["Concept"],
            properties=dict(name=name,description=description,standard_graph_role="MAP_BRIDGE_"+role,authority_class="SECONDARY_AI",
                            claim_boundary=SCOPE,projection_nonclaim="NO_FINAL_ANSWER_OR_NEW_W_UPDATE",source_path=str(path),
                            source_sha256=path.stem,**props)))
        return uid
    def edge(a,rel,b):relations.append(dict(from_uid=a,type=rel,to_uid=b,scope=SCOPE,authority_class="SECONDARY_AI",status="RECORDED"))
    def external(uid,name,labels=("Concept",)):
        anchors.append(dict(uid=uid,name=name,required_labels=list(labels)))
        return uid
    node(TOP,"첫 원문에서 둘째 문서로의 이동","STUDY","첫 선택을 고정하고 열린 문서의 제목 언급이 바꾼 다음 문서와 근거를 측정했다.",
         bridge_gate=root["bridgeGate"],depth_gate=root["depthGate"],w_gate=root["wGate"],new_model_calls=0,new_updates=0)
    edge(TOP,"JUDGED_BY",external("sym:Concept:hswm-bhgman-son","성자"));edge(TOP,"OBSERVED_BY",external("sym:Concept:hswm-bhgman-spirit","성령"))
    edge(TOP,"FOLLOWS_STUDY",external("sym:AbstractNode:hswm-map-resolution-20261210","지도 해상도와 두 문서의 근거 회수",("AbstractNode",)))
    states={p:external("sym:Concept:hswm-map-resolution-w-"+str(state["revision"]),"지도 선택 W r"+str(state["revision"])) for p,state in root["priorPolicies"].items()}
    for total in root["conditions"]:
        name=total["condition"];p=total["policy"]
        u=node(PREFIX+name,name,"CONDITION","같은 128개 질문, 첫 단계 판본과 두 번째 선택 규칙을 지정한 조건.",
               condition=name,first_policy=p,cue_mode=total["cueMode"],cases=total["cases"],first_relevant=total["firstRelevant"],
               doc_complete=total["docComplete"],complete=total["complete"],exact=total["exact"],changed_second=total["changedSecond"],
               read_bytes=total["readBytes"],macro_f1=total["macroF1"])
        edge(TOP,"HAS_CONDITION",u)
        if p in states:edge(u,"READS_STATE",states[p])
        for hit in (False,True):
            o=node(u+("-hit" if hit else "-miss"),name+" "+str(hit),"OUTCOME","주석의 모든 근거 문장 회수 여부.",complete=hit)
            edge(o,"IN_CONDITION",u)
    for case in cases:
        cid=case["caseId"]
        base,static=observed[cid,"fixed-lead-static"];after,body=observed[cid,"fixed-lead-body-cue"]
        selection=body["decision"];first=body["first"]
        witness=selection["witness"] if selection else None
        evidence={} if not witness else dict(mentioned_doc=witness["mentioned"],witness_sentence=witness["sentence"],
                  witness_start=witness["startByte"],witness_end=witness["endByte"],witness_sha256=witness["fragmentSha256"])
        u=node(PREFIX+cid,cid,"CASE","고정 첫 문장 지도에서 열린 첫 문서·다음 선택과 열두 조건의 주 종점.",
               path=FOLDER/(case_part[cid]+".jsonld"),case_id=cid,question_sha256=case["questionSha256"],
               first_doc=first,first_source_sha256=case["sourceSha256"]["@list"][first],static_second=static["decision"]["second"],
               actual_second=selection["second"],decision_reason=selection["reason"],source_fragment=case["@id"],**evidence)
        edge(TOP,"HAS_CASE",u)
        for row in case["measurements"]:
            condition=row["policy"]+"-"+row["cueMode"]
            edge(u,"HAS_OUTCOME",PREFIX+condition+("-hit" if row["complete"] else "-miss"))
    for c in root["contrasts"]:
        t,b=c["treatmentId"],c["controlId"]
        u=node(PREFIX+t+"-vs-"+b,t+" vs "+b,"CONTRAST","동일한 질문의 회복과 회귀를 각각 세는 대조.",treatment=t,control=b)
        edge(TOP,"HAS_CONTRAST",u);edge(u,"HAS_TREATMENT",PREFIX+t);edge(u,"HAS_CONTROL",PREFIX+b)
    paths=[SOURCE,*[FOLDER/(p["sha256"]+".jsonld") for p in root["casePackets"]],
           *[Path("_research/map_bridge_v1")/f for f in ("protocol.jsonld","cohort.json","study.py","bridge.py","run.py","policy-read.mjs","evaluate.py")]]
    return dict(schema_version="hswm-first-source-bridge/v1",bundle_uid=TOP,status="COMPLETED_BOUNDED_RETRIEVAL",
                nonclaim="NO_FINAL_ANSWER_EFFICACY",source_accessed_on="2026-12-10",
                artifact_bindings=[dict(path=str(p),sha256=sha((ROOT/p).read_bytes())) for p in paths],
                expected_counts=dict(nodes=len(nodes),anchors=len(anchors),relations=len(relations)),nodes=nodes,anchors=anchors,relations=relations)


if __name__=="__main__":print(json.dumps(build(),ensure_ascii=False,indent=2))
