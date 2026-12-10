"""Bind per-file predictions to measured traces, policy content and the preregistered scope test."""
import json

from lower_goal import BRANCHES, DIR, GOALS, ROOT, pinned
from syntax_scope import FRESH, LOWER_PIN, MODES, PROTOCOL

PIN="3638c251bcb12efd3465cefee49ba0acd2e4f37a190a12c2b84ba7987cabdbf7"
BUNDLE="ontology/development/HSWM_SYNTAX_SCOPE_2026-12-10.v1.json"
ENTRY="sym:AbstractNode:hswm-syntax-scope-20261210"
PREF="sym:Concept:hswm-syntax-scope-"


def project():
    path=DIR/(PIN+".jsonld");d=pinned(path,PIN);nodes=[];rels=[]
    def node(k,role,name,desc,**props):
        uid=PREF+k if k else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if k else ["AbstractNode","Concept"],properties=dict(
            standard_graph_role="SCOPE_"+role,name=name,description=desc,authority_class="SECONDARY_AI",
            claim_boundary="FIXED_NATIVE_POLICIES_SCOPED_JS_CUES",projection_nonclaim="NO_GENERAL_SYNTAX_OR_W_EFFICACY",**props)))
        return uid
    def edge(src,rel,dst):
        rels.append(dict(from_uid=src,type=rel,to_uid=dst,scope="SYNTAX_SCOPE_STUDY",status="RECORDED",authority_class="SECONDARY_AI"))
    root=node("","ROOT","같은 W에서 구문 위치 개입","세 종류의 입력 결속을 같은 하위 저널에 전달한 결과",
              source_path=str(path.relative_to(ROOT)),source_sha256=PIN,new_model_calls=0,policy_writes=0)
    groups={g:node("group-"+g,"COHORT",g,"사전에 분리한 원문 모집단",cohort=g)
            for g in ("primary","previous","primary-import","primary-return","previous-import","previous-return")}
    son,spirit=["sym:Concept:hswm-bhgman-"+k for k in ("son","spirit")]
    gate=node("criterion","CRITERION","구문 위치의 독립 기여 판정","새 12파일에서 두 기준과 비교하고 학습 위임의 효능은 직접 규칙과 대조",
              expected_cases=12,minimum_gains=1,maximum_losses=0,source_path="_research/w_recovery_causality_v1/syntax-scope-protocol.md",
              source_sha256=PROTOCOL)
    edge(root,"USES_SCOPE_CRITERION",gate);edge(gate,"ON_SCOPE_COHORT",groups["primary"]);edge(gate,"OWNED_BY",son);edge(root,"OBSERVED_BY",spirit)
    policies={}
    for b,info in d["policies"].items():
        policies[b]=node(b,"POLICY",b,"원 학습에 결속된 동일 하위 W",branch=b,revision=info["policyKey"]["revisionId"],
                         policy_sha256=info["contentSha256"],journal_head=info["head"],evidence_sha256=info["evidenceSha256"])
    for c in d["sourcesEvaluated"]:
        sha=c["sha"];age="previous" if c["previous"] else "primary"
        case=node("file-"+sha,"FILE",c["path"],"UTF-8 원문 지문·독립 구문 판정 및 관측된 선언 수",
                  source_sha256=sha,commonjs=c["commonjs"],module=c["module"],site_count=len(c["sites"]),assigned_goal=c["assigned"])
        edge(case,"IN_SCOPE_COHORT",groups[age]);edge(case,"IN_SCOPE_COHORT",groups[age+"-"+c["group"]])
        for mode in MODES:
            fields={}
            for g in GOALS:
                item=next(v for v in c["conditions"] if v["goal"]==g and v["mode"]==mode)
                fields[g+"_gates"]="".join(map(str,item["gates"]));fields[g+"_direct"]=not any(item["gates"])
                for b in BRANCHES:
                    fields[g+"_"+b]=item[b]["pass"];fields[g+"_"+b+"_trace"]=item[b]["trace"]
            read=node(mode+"-"+sha,"READ",mode,"같은 원문에서 두 목표·두 하위 위임이 실제로 낸 결과",
                      binding_mode=mode,source_sha256=sha,**fields)
            edge(root,"HAS_SCOPE_READ",read);edge(read,"ON_SCOPE_FILE",case)
            for b in BRANCHES:edge(read,"USED_SCOPE_POLICY",policies[b])
    return dict(schema_version="hswm-syntax-scope/v1",bundle_uid=root,status="MEASURED",nonclaim="NO_NEW_LEARNING_OR_GENERAL_SYNTAX_PROOF",
        source_accessed_on="2026-12-10",nodes=nodes,relations=rels,artifact_bindings=[
        dict(path=str((DIR/(p+ext)).relative_to(ROOT)),sha256=p) for p,ext in ((PIN,".jsonld"),(FRESH,".json"),(LOWER_PIN,".jsonld"))]+[
        dict(path="_research/w_recovery_causality_v1/syntax-scope-protocol.md",sha256=PROTOCOL)],
        anchors=[dict(uid=son,name="성자",required_labels=["Concept"]),dict(uid=spirit,name="성령",required_labels=["Concept"])],
        expected_counts=dict(nodes=len(nodes),relations=len(rels),anchors=2))


if __name__=="__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
