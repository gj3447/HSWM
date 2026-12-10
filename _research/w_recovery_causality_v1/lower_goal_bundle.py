"""Condense the measured lower paths into the native research workspace; keep raw CAS pins in the receipt."""
import json

from lower_goal import BRANCHES, CONTEXT, DIR, GOALS, HERE, IMPORTS, MODES, NS, PREVIOUS, PROTO, RETURNS, ROOT, pinned

PIN="279b8e290bba82e4e3d264bc8e5d140e81f1bc0e3c98f5598d4590911f3895cb"
BUNDLE="ontology/development/HSWM_LOWER_GOAL_2026-12-10.v1.json"
ENTRY="sym:AbstractNode:hswm-lower-goal-20261210"
PREFIX="sym:Concept:hswm-lower-goal-"


def project():
    src=DIR/(PIN+".jsonld");d=pinned(src,PIN);nodes=[];edges=[]
    def node(k,role,title,description,**props):
        uid=PREFIX+k if k else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if k else ["AbstractNode","Concept"],properties=dict(
            name=title,description=description,standard_graph_role="LOWER_GOAL_"+role,authority_class="SECONDARY_AI",
            claim_boundary="FROZEN_RECONSTRUCTED_LOWER_PROGRAMS",projection_nonclaim="NO_POPULATION_EFFECT_OR_SHARED_WRITE",**props)))
        return uid
    def link(a,rel,b):
        edges.append(dict(from_uid=a,type=rel,to_uid=b,scope="LOWER_PARSE_GOAL_INTERVENTION",authority_class="SECONDARY_AI",status="RECORDED"))
    root=node("","ROOT","하위 위임의 요청 목표 결속","같은 정책과 프로그램에서 파일 지정 목표와 실제 요청 목표를 대조한다.",
              source_path=str(src.relative_to(ROOT)),source_sha256=PIN,model_calls=0,shared_writes=0)
    groups={g:node("group-"+g,"GROUP",g,"사전에 정한 평가군",cohort=g)
            for g in ("import","return","import-context","import-fixed","return-context","return-fixed")}
    gate=node("program","CRITERION","하위 목표 교정 판정","import의 정답 가능 범위와 return의 회귀·직접 규칙 우위를 확인한다.",
              expected_cases=10,minimum_gains=1,maximum_losses=0,source_path="_research/w_recovery_causality_v1/lower-goal-protocol.md",
              source_sha256=PROTO)
    son,spirit=["sym:Concept:hswm-bhgman-"+r for r in ("son","spirit")]
    link(root,"USES_LOWER_CRITERION",gate);link(gate,"OWNED_BY",son);link(root,"OBSERVED_BY",spirit)
    link(gate,"PRIMARY_GROUP",groups["import"]);link(gate,"TRANSFER_GROUP",groups["return"])
    policies={}
    for b,p in d["policies"].items():
        uid=node(b,"POLICY",b,"새 프로세스에서 재개한 하위 W",branch=b,policy_uid=p["policyKey"]["atomUid"],revision=p["policyKey"]["revisionId"],
                 policy_sha256=p["contentSha256"],head=p["head"],credit_sha256=p["evidenceSha256"])
        policies[b]=uid;link(root,"LOWER_POLICY",uid)
    for i,r in enumerate(d["training"]):
        uid=node("train-"+str(i),"FEEDBACK",str(i+1),"같은 파일에서 여덟 규칙 조합을 실행해 관측한 피드백",source_sha256=r["sha"],
                 observation_sha256=r["measurement"],event_sha256=r["event"],syntax_exit=r["exit"])
        for p in policies.values():link(p,"LOWER_TRAINED_ON",uid)
    by={(r["sha"],r["mode"],r["goal"],r["branch"]):r for r in d["reads"]}
    for c in d["inputs"]:
        sha=c["sha"];group=c["group"]
        case=node("file-"+sha,"CASE",c["path"],"같은 원문에 대한 두 실제 구문 판정",source_sha256=sha,
                  commonjs=c["commonjs"],module=c["module"],assigned_goal=c["assigned"])
        link(case,"IN_LOWER_GROUP",groups[group]);link(case,"IN_LOWER_GROUP",groups[group+("-context" if c["recording"]==CONTEXT else "-fixed")])
        for mode in MODES:
            for rule in (*BRANCHES,"three-rule"):
                cj,es=[by[sha,mode,g,rule if rule in BRANCHES else "bias"] for g in GOALS]
                details={}
                if rule in BRANCHES:
                    details=dict(policy_sha256=cj["policy"],cjs_trace=cj["trace"],esm_trace=es["trace"],cjs_choice=cj["chosen"],esm_choice=es["chosen"],
                                 cjs_request=cj["request"],esm_request=es["request"],journal_head=cj["head"])
                    cp,mp=cj["prediction"],es["prediction"]
                else:
                    cp,mp=(not any(o[g] for g in ("exportInCjs","importInCjs","returnInEsm")) for o in (cj,es))
                uid=node(mode+"-"+rule+"-"+sha,"READ" if rule in BRANCHES else "RULE",rule,"두 목표에서 고정 정책 또는 직접 규칙의 예측",
                         binding_mode=mode,branch=rule,source_sha256=sha,cjs_predicts_pass=cp,esm_predicts_pass=mp,**details)
                link(uid,"ON_LOWER_FILE",case)
                if rule in BRANCHES:link(uid,"USED_LOWER_STATE",policies[rule]);link(root,"HAS_LOWER_PAIR",uid)
    files=[dict(path=str((DIR/(p+suffix)).relative_to(ROOT)),sha256=p) for p,suffix in ((PIN,".jsonld"),(IMPORTS,".json"),(RETURNS,".json"),(PREVIOUS,".jsonld"))]
    files.append(dict(path="_research/w_recovery_causality_v1/lower-goal-protocol.md",sha256=PROTO))
    return dict(schema_version="hswm-lower-goal/v1",bundle_uid=root,status="MEASURED",source_accessed_on="2026-12-10",
        nonclaim="NO_AUTONOMOUS_PROGRAM_CHANGE_OR_GENERAL_EFFICACY",artifact_bindings=files,nodes=nodes,relations=edges,
        anchors=[dict(uid=son,name="성자",required_labels=["Concept"]),dict(uid=spirit,name="성령",required_labels=["Concept"])],
        expected_counts=dict(nodes=len(nodes),relations=len(edges),anchors=2))


if __name__=="__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
