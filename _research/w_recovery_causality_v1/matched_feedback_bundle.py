"""Project the equal-budget intervention and the fixed comparator into the native workspace."""
import json

from matched_feedback import CONTEXT, DIR, INVENTORY, NATURAL, PROTOCOL, TRAINING, pinned
from syntax_adaptation_data import ROOT

PIN = "9718811f4d8f67a00eeb123efb5c314598748d39053207f376ecfcb8486076ca"
BUNDLE = "ontology/development/HSWM_MATCHED_FEEDBACK_2026-12-10.v1.json"
PREFIX = "sym:Concept:hswm-matched-feedback-"
ENTRY = "sym:AbstractNode:hswm-matched-feedback-20261210"


def project():
    path = DIR/(PIN+".jsonld")
    data = pinned(path,PIN)
    nodes, relations = [], []
    def node(key,role,name,description,**props):
        uid=PREFIX+key if key else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if key else ["AbstractNode","Concept"],
                          properties=dict(name=name,description=description,standard_graph_role="MATCHED_"+role,
                                          authority_class="SECONDARY_AI",claim_boundary="EQUAL_UPPER_EXECUTIONS_ARCHIVED_LOWER_FORECASTS",
                                          projection_nonclaim="NO_NEW_LLM_OR_GENERAL_DOMAIN_GAIN",**props)))
        return uid
    def edge(a,rel,b):
        relations.append(dict(from_uid=a,type=rel,to_uid=b,scope="MATCHED_FEEDBACK_STUDY",authority_class="SECONDARY_AI",status="RECORDED"))
    root=node("","ROOT","같은 예산에서 두 실행의 피드백","반복 위임과 상보 위임의 학습·새 프로세스 평가를 대조한다.",
              source_path=str(path.relative_to(ROOT)),source_sha256=PIN,model_calls=0,shared_writes=0)
    son,spirit=["sym:Concept:hswm-bhgman-"+v for v in ("son","spirit")]
    groups={g:node("group-"+g,"COHORT",g,"사전 고정된 평가군",cohort=g) for g in ("primary","context-holdout","fixed-holdout","previous-node")}
    criterion=node("criterion","CRITERION","상보 위임 채택 기준","반복 대비 회복 및 회귀, 고정 위임 성적과 비교",
                   treatment="complement",control="repeat",fixed_arm="bias",goal="module",expected_cases=10,
                   minimum_gains=1,maximum_losses=0,source_path="_research/w_recovery_causality_v1/matched-feedback-protocol.md",
                   source_sha256=PROTOCOL)
    edge(root,"USES_CRITERION",criterion);edge(criterion,"OWNED_BY",son);edge(root,"OBSERVED_BY",spirit)
    edge(criterion,"ON_MATCHED_COHORT",groups["primary"])
    cases={}
    for row in data["inputs"]:
        group=row["cohort"]
        if group not in ("primary","previous-node"):
            continue
        sha=row["sha"]
        uid=node("case-"+sha,"CASE",sha,"같은 평가 파일에 적용한 두 구문 판정",source_sha256=sha,
                 module=row["module"],commonjs=row["commonjs"])
        cases[sha]=uid
        edge(uid,"IN_MATCHED_COHORT",groups[group])
        if group=="primary":
            edge(uid,"IN_MATCHED_COHORT",groups["context-holdout" if row["recording"]==CONTEXT else "fixed-holdout"])
        fixed=node("bias-"+sha,"CONTROL","bias","같은 파일에서 고정 위임이 낸 보관 예측",matched_arm="bias",predicts_pass=row["bias"])
        edge(fixed,"SCORED_MATCHED_CASE",uid)
    states={}
    def policy(sha,rev):
        if sha not in states:
            states[sha]=node("w-"+sha,"POLICY",f"upper r{rev}","실제 반영되거나 읽힌 W 내용",revision=rev,policy_sha256=sha)
        return states[sha]
    for run in data["runs"]:
        arm,phase=run["arm"],run["phase"]
        job=node(arm+"-"+phase,"RUN",arm+" "+phase,"별도 프로세스에서 연 저널의 처음과 마지막 머리",arm=arm,phase=phase,
                 initial_head=run["start"]["head"],final_head=run["end"]["head"])
        edge(root,"HAS_RUN",job)
        for field,rel in (("start","OPENED_WITH"),("end","CLOSED_WITH")):
            edge(job,rel,policy(run[field]["policySha256"],run[field]["revision"]))
        for i,row in enumerate(run["rows"]):
            sha,rev=row["sha"],row["revision"]; before=policy(row["policy"],rev)
            k=f"{arm}-{phase}-{i}"
            if phase=="fit":
                uid=node(k,"BATCH",arm,"한 관측과 두 독립 상위 실행에 결속한 원자 반영",matched_arm=arm,source_sha256=sha,
                         measurement_sha256=row["measurement"],feedback_sha256=row["feedback"],prior_digest=row["policy"],
                         next_digest=row["successor"],prior_revision=rev,observed_pass=row["observedPass"])
                edge(root,"HAS_BATCH",uid);edge(uid,"GENERATED",policy(row["successor"],rev+1))
                for j,slot in enumerate(row["slots"],1):
                    sn=node(k+"-"+str(j),"SLOT",slot["branch"],"호출된 위임의 실제 응답과 독립 관측 보상",ordinal=j,
                            branch=slot["branch"],execution_id=slot["executionId"],trace_sha256=slot["upperTrace"],
                            lower_trace=slot["lowerTrace"],predicts_pass=slot["prediction"]=="1",reward=slot["reward"],
                            request_sha256=slot["request"],wire_request=slot["wireRequest"],wire_response=slot["wireResponse"])
                    edge(uid,"HAS_MATCHED_SLOT",sn)
            elif phase=="audit":
                uid=node(k,"READ",arm,"현재 정책을 읽은 실제 평가 실행",matched_arm=arm,source_sha256=sha,
                         predicts_pass=row["prediction"]=="1",request_sha256=row["request"],trace_sha256=row["upperTrace"],
                         lower_trace=row["lowerTrace"])
                edge(uid,"SCORED_MATCHED_CASE",cases[sha])
            else:
                uid=node(k,"WARM",arm,"공통 초기 학습",source_sha256=sha,reward=row["reward"],feedback_sha256=row["feedback"])
                edge(uid,"GENERATED",policy(row["successor"],rev+1))
            edge(job,"HAS_STEP",uid);edge(uid,"USED",before)
    files=[dict(path=str((DIR/(p+suffix)).relative_to(ROOT)),sha256=p) for p,suffix in (
        (PIN,".jsonld"),(INVENTORY,".json"),(TRAINING,".json"),(NATURAL,".jsonld"))]
    files.append(dict(path="_research/w_recovery_causality_v1/matched-feedback-protocol.md",sha256=PROTOCOL))
    return dict(schema_version="hswm-matched-feedback/v1",bundle_uid=root,status="MEASURED",
                nonclaim="NO_GENERAL_DOMAIN_GAIN_OR_SHARED_POLICY_UPDATE",source_accessed_on="2026-12-10",
                artifact_bindings=files,nodes=nodes,relations=relations,anchors=[dict(uid=son,name="성자",required_labels=["Concept"]),
                dict(uid=spirit,name="성령",required_labels=["Concept"])],expected_counts=dict(nodes=len(nodes),relations=len(relations),anchors=2))


if __name__=="__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
