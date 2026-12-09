"""Project the measured feature factorial as source, policy, input, feedback and criterion nodes."""
import json

from export_feature import CONTEXT, DIR, INVENTORY, NATURAL, PROTOCOL, TRAINING, pinned
from syntax_adaptation_data import ROOT
from export_feature_opportunity import enumerate_routes, full_forecasts

PIN = "b037db595f39598afa4de2301bcefb7c8a3b8faca69d5729232431aceabaaed4"
BUNDLE = "ontology/development/HSWM_W_EXPORT_FEATURE_2026-12-09.v1.json"
PREDECESSOR = "9cf6f9310c298d715c41e43ace5c52105e6c3b37a843fda0756fcdfa9f1755f1"
PREFIX = "sym:Concept:hswm-export-feature-"
ENTRY = "sym:AbstractNode:hswm-export-feature-20261209"


def project():
    data = pinned(DIR/(PIN+".jsonld"),PIN)
    nodes,edges = [], []
    def node(key,role,name,description,**fields):
        uid=PREFIX+key if key else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if key else ["AbstractNode","Concept"],
                          properties=dict(name=name,description=description,standard_graph_role="EXPORT_"+role,
                                          authority_class="SECONDARY_AI",claim_boundary="PAIRED_FIXED_PUBLIC_COHORT",
                                          projection_nonclaim="NO_GENERAL_DOMAIN_TRANSFER",**fields)))
        return uid
    def edge(a,rel,b):
        edges.append(dict(from_uid=a,type=rel,to_uid=b,scope="EXPORT_FEATURE_INTERVENTION",
                          authority_class="SECONDARY_AI",status="RECORDED"))
    root=node("","ROOT","함수 내보내기 특징의 개입","같은 상위 W에서 특징을 학습·평가 때 각각 가리거나 제시한다.",
              model_calls=data["newModelCalls"],shared_writes=data["sharedWrites"],
              source_path=str((DIR/(PIN+".jsonld")).relative_to(ROOT)),source_sha256=PIN)
    sources,policies={},{}
    groups={g:node("group-"+g,"COHORT",g,"사전 구분한 평가군",cohort=g) for g in (
        "primary","context-holdout","fixed-holdout","previous-node")}
    criterion=node("criterion","CRITERION","독립 평가 회복 기준","실측 학습·평가와 양쪽 마스킹의 짝대조",
                   goal="module",treatment="11",control="00",expected_cases=10,minimum_gains=1,maximum_losses=0,
                   source_path="_research/w_recovery_causality_v1/export-feature-protocol.md",source_sha256=PROTOCOL)
    son,spirit=("sym:Concept:hswm-bhgman-"+k for k in ("son","spirit"))
    edge(root,"USES_CRITERION",criterion);edge(criterion,"ON_COHORT",groups["primary"])
    edge(criterion,"OWNED_BY",son);edge(root,"OBSERVED_BY",spirit)
    prior=node("diagnosis","SOURCE","선행 특징 충돌 진단","성자의 보류가 요청한 성령의 네 위임 비교",
               source_path=str((DIR/(PREDECESSOR+".jsonld")).relative_to(ROOT)),source_sha256=PREDECESSOR)
    edge(root,"WAS_INFORMED_BY",prior)
    forecasts=full_forecasts()
    for index,route in enumerate(enumerate_routes(data,forecasts)):
        mapping=" / ".join(k+"="+b for k,b in zip(route["groups"],route["picks"],strict=True))
        result=node("posthoc-"+str(index),"FULL_INFORMATION",mapping,"두 위임이 낸 고정 응답을 모두 사용해 계산한 사후 위임표",
                    extended=route["extended"],mapping=mapping,fit_correct=route["fit"],primary_correct=route["primary"],
                    node_correct=route["previous-node"],method="POST_HOC_ENUMERATION_WITH_PAIRED_DELEGATE_RESPONSES")
        edge(root,"HAS_DIAGNOSTIC",result)
    for i in data["inputs"]:
        sha=i["sha"];cohort=i["cohort"];evaluation=cohort in ("primary","previous-node")
        uid=node("input-"+sha,"EVALUATION_INPUT" if evaluation else "TRAIN_INPUT",sha,"원문 판본에 결속한 특징과 구문 판정",
                 source_sha256=sha,partition=cohort,direct_function=i["directFunction"],inside_template=i["inside"],
                 module=i["module"],commonjs=i["commonjs"],recording_sha256=i["recording"],
                 **({b+"_forecast":v[0] for b,v in forecasts[sha].items()} if sha in forecasts else {}),
                 **({b+"_trace":v[1] for b,v in forecasts[sha].items()} if sha in forecasts else {}))
        sources[sha]=uid
        if evaluation:
            edge(uid,"IN_EXPORT_COHORT",groups[cohort])
        if cohort=="primary":
            edge(uid,"IN_EXPORT_COHORT",groups["context-holdout" if i["recording"]==CONTEXT else "fixed-holdout"])
    def policy(sha,rev):
        if sha not in policies:
            policies[sha]=node("policy-"+sha,"POLICY","upper r"+str(rev),"이번 격리 실험에서 사용한 상위 정책",
                               revision=rev,policy_sha256=sha)
        return policies[sha]
    for run in data["workers"]:
        cell,phase=run["cell"],run["phase"]
        job=node(phase+"-"+cell,"RUN",phase+" "+cell,"프로세스 시작·종료 시점의 정책과 저널",
                 feature_cell=cell,phase=phase,start_head=run["start"]["head"],end_head=run["end"]["head"])
        edge(root,"HAS_EXPORT_RUN",job)
        edge(job,"OPENED_WITH",policy(run["start"]["policySha256"],run["start"]["revision"]))
        edge(job,"CLOSED_WITH",policy(run["end"]["policySha256"],run["end"]["revision"]))
        for r in run["rows"]:
            sha=r["sha"];key=phase+"-"+cell+"-"+str(r["ordinal"])
            fields=dict(source_sha256=sha,feature_cell=cell,visible=run["visible"],used_bit=r["values"][-1],
                        measured_bit=r["measuredFunction"],read_digest=r["policy"],read_revision=r["revision"],
                        branch=r["branch"],predicts_pass=r["prediction"]=="1",upper_trace=r["upperTrace"],
                        lower_trace=r["lowerTrace"],request_sha256=r["request"])
            if phase=="audit":
                uid=node(key,"READ","평가 "+cell,"평가 요청의 실제 특징·정책·선택과 위임 응답",**fields)
                edge(root,"HAS_EXPORT_READ",uid);edge(uid,"ON_EXPORT_INPUT",sources[sha])
            else:
                uid=node(key,"UPDATE","학습 "+cell,"관측 보상을 소비한 네이티브 갱신과 후속 정책",**fields,
                         reward=r["reward"],oracle=r["oracle"],observed_pass=r["observedPass"],measurement_sha256=r["measurement"],
                         feedback_sha256=r["feedback"],successor_digest=r["successor"])
                edge(root,"HAS_EXPORT_UPDATE",uid);edge(uid,"ON_EXPORT_TRAINING",sources[sha])
                edge(uid,"GENERATED_UPPER",policy(r["successor"],r["revision"]+1))
            edge(job,"HAS_EXPORT_STEP",uid);edge(uid,"READ_UPPER",policy(r["policy"],r["revision"]))
    files=[dict(path=str((DIR/(p+suffix)).relative_to(ROOT)),sha256=p) for p,suffix in (
        (PIN,".jsonld"),(INVENTORY,".json"),(TRAINING,".json"),(NATURAL,".jsonld"),(PREDECESSOR,".jsonld"))]
    files.append(dict(path="_research/w_recovery_causality_v1/export-feature-protocol.md",sha256=PROTOCOL))
    return dict(schema_version="hswm-export-feature/v1",bundle_uid=root,status="MEASURED",
                nonclaim="TWO_ARCHIVED_DELEGATES_AND_SCOPED_PUBLIC_COHORTS",source_accessed_on="2026-12-09",
                artifact_bindings=files,anchors=[dict(uid=son,name="성자",required_labels=["Concept"]),
                                                dict(uid=spirit,name="성령",required_labels=["Concept"])],
                nodes=nodes,relations=edges,expected_counts=dict(nodes=len(nodes),relations=len(edges),anchors=2))


if __name__ == "__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
