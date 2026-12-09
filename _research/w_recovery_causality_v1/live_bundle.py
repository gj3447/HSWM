"""Project the two authorized live experiments and a separately labelled fixed-output diagnostic."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = "ontology/development/HSWM_LIVE_W_2026-12-09.v1.json"
ROOT_ID = "sym:AbstractNode:hswm-live-w-20261209"
PREFIX = "sym:Concept:hswm-live-w-20261209-"
PINS = {"literature":"8d5079df384c7a801a599b5253e5248e072aad700fac52d44e3f8c10068fd578",
        "guard":"de8395bb6d723f135acddcf384968ce1356e2bae12140ca21d0348118e74fea6",
        "traversal":"57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"}


def project():
    nodes, relations, files = [], [], []

    def node(name, role, title, description, **props):
        uid = PREFIX+name if name else ROOT_ID
        nodes.append({"uid":uid,"labels":["Concept"] if name else ["Concept","AbstractNode"],
                      "properties":dict(name=title,standard_graph_role="LIVE_"+role,description=description,
                                        authority_class="SECONDARY_AI",claim_boundary="WITHIN_PAIRED_STUDY",
                                        projection_nonclaim="NO_POPULATION_EFFECT_OR_SHARED_POLICY_PROMOTION",**props)})
        return uid

    def edge(a, relation, b):
        relations.append(dict(from_uid=a,type=relation,to_uid=b,scope="PAIRED_LIVE_STUDY",
                              authority_class="SECONDARY_AI",status="RECORDED"))

    root = node("", "ROOT", "실모델의 판단·W 재개 실험", "2026-12-09 오너 로컬 Qwen 결과와 같은 응답의 사후 진단")
    data, sources = {}, {}
    for name,pin in PINS.items():
        path=f"evidence/hswm_live_w_2026-12-09/{pin}.json"
        raw=(ROOT/path).read_bytes()
        if hashlib.sha256(raw).hexdigest()!=pin:
            raise ValueError("receipt bytes differ")
        files.append(dict(path=path,sha256=pin))
        sources[name]=node(name+"-source","SOURCE",name,"요청 원문을 제외한 실행 영수증",
                           source_path=path,source_sha256=pin)
        data[name]=json.loads(raw)
    lit, guard, multi = (data[k] for k in ("literature","guard","traversal"))
    if guard["live_result_sha256"]!=PINS["literature"]:
        raise ValueError("guard did not consume this live trial")
    def study(key, description, source, **props):
        uid=node(key,"STUDY",key,description,study_id=key,**props)
        edge(root,"HAS_CONCEPT",uid)
        edge(uid,"HAS_SOURCE",sources[source])
        return uid
    def arm(study_uid,key,name):
        uid=node(key+"-"+name,"ARM",name,"같은 분모에서 비교할 조건",arm=name)
        edge(uid,"IN_STUDY",study_uid)
        return uid
    def compare(study_uid,key,arms,t,c,operation):
        uid=node(key+"-"+t+"-vs-"+c,"CONTRAST",t+" vs "+c,"조건과 방향이 지정된 동일 문항 대조",
                 treatment=t,control=c,operation=operation)
        edge(uid,"HAS_TREATMENT",arms[t]); edge(uid,"HAS_CONTROL",arms[c]); edge(uid,"IN_STUDY",study_uid)
    def observation(study_uid,arm_uid,case_uid,key,**props):
        uid=node(key,"OBSERVATION",key,"문항·조건별 종점",**props)
        edge(uid,"IN_STUDY",study_uid); edge(uid,"USES_ARM",arm_uid); edge(uid,"ON_CASE",case_uid)
        return uid
    replay={(r["case"],r["arm"]):r for r in guard["rows"]}
    for key,is_dev in (("literature-dev",True),("availability",False)):
        base=study(key,"고정 문항의 지시문과 사후 관측 확인", "literature",w_intervention=False,
                   unit="CASE" if is_dev else "CONTROLLED_MEMBER",cohort_size=9 if is_dev else 2)
        arms={a:arm(base,key,a) for a in ("original","decision-first","original-guard","decision-first-guard")}
        compare(base,key,arms,"decision-first","original","PROMPT")
        for a in ("original","decision-first"):
            compare(base,key,arms,a+"-guard",a,"POST_HOC_GUARD")
        included=[r for r in lit["rows"] if (r["group"]=="dev")==is_dev]
        for case in sorted({r["case"] for r in included}):
            items=[r for r in included if r["case"]==case]
            if len(items)!=2 or {i["arm"] for i in items}!={"original","decision-first"} or len({i["view_sha256"] for i in items})!=1:
                raise ValueError("unpaired live cases")
            c=node(key+"-"+case,"CASE",case,"두 조건에 공유한 입력",case_id=case,view_sha256=items[0]["view_sha256"])
            edge(c,"IN_STUDY",base)
            for r in items:
                a=r["arm"]
                obs=observation(base,arms[a],c,key+"-"+case+"-"+a,correct=r["correct"],reason=r["reason"],
                                origin="FRESH_GENERATION",tokens=r["tokens"],request_sha256=r["request_sha256"],
                                response_sha256=r["response_sha256"])
                edge(obs,"DERIVED_FROM",sources["literature"])
                rr=replay[case,a]
                if rr["original_response_sha256"]!=r["response_sha256"] or rr["before"]!=r["correct"]:
                    raise ValueError("mixed replay source")
                edited=observation(base,arms[a+"-guard"],c,key+"-"+case+"-"+a+"-guard",correct=rr["after"],
                                   reason=rr["branch"],origin="POST_HOC_FIXED_OUTPUT",tokens=0,
                                   response_sha256=rr["transformed_sha256"])
                edge(edited,"USED",obs); edge(edited,"DERIVED_FROM",sources["guard"])
    cohort=study("multihop","같은 질문에 동결·학습 W가 내린 최종 판단", "traversal",w_intervention=True,
                 cohort_size=multi["test_cases"],unit="AUTHORED_COMPOSITION",process_evidence=multi["process_evidence"])
    arms={a:arm(cohort,"multihop",a) for a in ("frozen","trained")}
    compare(cohort,"multihop",arms,"trained","frozen","TRAINED_POLICY")
    states={}
    def state(uid,rev,pin):
        key=(uid,rev)
        if key not in states:
            n=node(f"policy-{len(states)}","POLICY",uid,"실행에서 관측한 정확한 정책 내용",policy_uid=uid,
                   revision=rev,policy_sha256=pin)
            states[key]=(n,pin)
            edge(n,"IN_STUDY",cohort)
        n, stored=states[key]
        if pin!=stored:
            raise ValueError("different content at one policy key")
        return n
    for i,u in enumerate(multi["updates"]):
        old=state(u["policy_uid"],u["prior"],u["prior_sha256"])
        new=state(u["policy_uid"],u["successor"],u["successor_sha256"])
        upd=node("update-"+str(i),"UPDATE",u["case_id"],"훈련 사례의 실행 피드백에 결속된 반영",
                 case_id=u["case_id"],reward=u["reward"],trace_sha256=u["trace_sha256"],outcome_sha256=u["outcome_sha256"],
                 prior_revision=u["prior"],successor_revision=u["successor"],prior_digest=u["prior_sha256"],successor_digest=u["successor_sha256"])
        edge(upd,"IN_STUDY",cohort);edge(upd,"USED",old);edge(new,"WAS_GENERATED_BY",upd);edge(upd,"DERIVED_FROM",sources["traversal"])
    cases={}
    for e in multi["episodes"]:
        if e["mode"]!="AUDIT":
            continue
        label=e["case_id"]
        if label not in cases:
            cases[label]=node("multihop-"+label,"CASE",label,"동결·학습 평가의 같은 질문",case_id=label)
            edge(cases[label],"IN_STUDY",cohort)
        hops=e["hops"]; a=e["arm"]
        obs=observation(cohort,arms[a],cases[label],"multihop-"+label+"-"+a,correct=e["qualified"],
                        scalar_correct=e["correct"],reason=e["reason"],origin="FRESH_GENERATION",
                        tokens=sum(h["tokens"] for h in hops),terminal_status=e["status"],traversal_sha256=e["traversal_sha256"])
        edge(obs,"DERIVED_FROM",sources["traversal"])
        for i,h in enumerate(hops):
            use=node(f"hop-{label}-{a}-{i}","HOP",h["vertex"],"해당 순회에서 실행한 연산자와 읽은 W",
                     ordinal=i+1,operator=h["operator"],action=h["action"],trace_sha256=h["trace_sha256"],
                     policy_digest=h["policy_sha256"],policy_revision=h["revision"],
                     request_sha256=h["wire_request"],response_sha256=h["wire_response"])
            edge(obs,"HAS_HOP",use);edge(use,"USES_STATE",state(h["policy_uid"],h["revision"],h["policy_sha256"]))
    return dict(schema_version="hswm-live-w/v1",bundle_uid=root,status="COMPLETED_BOUNDED_EXPERIMENTS",
                nonclaim="NO_UNSEEN_DOMAIN_OR_POPULATION_EFFECT",source_accessed_on="2026-12-09",
                authority_boundary="SECONDARY_AI. Two isolated provider studies and an explicitly post-hoc no-call diagnostic.",
                artifact_bindings=files,expected_counts=dict(nodes=len(nodes),relations=len(relations),anchors=0),
                anchors=[],nodes=nodes,relations=relations)


if __name__=="__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
