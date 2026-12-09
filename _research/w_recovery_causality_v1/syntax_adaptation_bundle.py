"""Map the measured W admissions and fresh-process choices into the existing w-syntax workspace."""
import json

from syntax_adaptation_data import DIR, NATURAL, PROTOCOL, ROOT, pinned
from syntax_adaptation import TRAINING

PIN = "0b7adc978f5b86fabfa0d5eb0111914b1e00e088da02454690632a051a9d052e"
BUNDLE = "ontology/development/HSWM_W_SYNTAX_ADAPTATION_2026-12-09.v1.json"
PREFIX = "sym:Concept:hswm-syntax-adapt-"
ENTRY = "sym:AbstractNode:hswm-syntax-adapt-20261209"
PREVIOUS = "sym:AbstractNode:hswm-w-syntax-20261209"


def project():
    path = DIR/(PIN+".jsonld")
    data = pinned(path,PIN)
    nodes, relations = [], []

    def node(key, role, title, description, **props):
        uid = PREFIX + key if key else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if key else ["AbstractNode","Concept"],
                          properties=dict(name=title,description=description,standard_graph_role="ADAPT_"+role,
                                          authority_class="SECONDARY_AI",claim_boundary="ISOLATED_UPPER_W_RECORDED_DELEGATES",
                                          projection_nonclaim="NO_NEW_LANGUAGE_MODEL_OR_CROSS_DOMAIN_GENERALIZATION",**props)))
        return uid

    def edge(a, relation, b):
        relations.append(dict(from_uid=a,type=relation,to_uid=b,scope="SYNTAX_GOAL_ADAPTATION",
                              authority_class="SECONDARY_AI",status="RECORDED"))

    root = node("", "ROOT", "검사 목표 변경의 상위 W 적응", "같은 상위 W에서 두 보상 조건을 분기해 새 프로세스에서 검증",
                model_calls=data["newModelCalls"],shared_writes=data["sharedWrites"],criterion_met=data["criterion"]["pass"],
                process_witness=data["processWitness"],source_path=str(path.relative_to(ROOT)),source_sha256=PIN)
    edge(root,"EXTENDS",PREVIOUS)
    oracles = {r["sha"]:r for r in data["checkerResults"]}
    inputs, policies = {}, {}
    training = pinned(DIR/(TRAINING+".json"),TRAINING)["rows"]
    natural = pinned(DIR/(NATURAL+".jsonld"),NATURAL)["cohort"]["audit"]
    groups = {r["sha"]:(r["inside"],"warmup" if i<8 else "adapt") for i,r in enumerate(training)}
    groups.update({r["sourceSha256"]:(r["insideTemplate"],"audit") for r in natural})

    def policy(sha, rev):
        if sha not in policies:
            policies[sha] = node("policy-"+sha,"POLICY",f"upper r{rev}","네이티브 정책의 내용 지문과 판본",
                                 revision=rev,policy_sha256=sha)
        return policies[sha]

    for run in data["workers"]:
        arm, phase = run["arm"], run["phase"]
        job = node(arm+"-"+phase,"RUN",arm+" "+phase,"프로세스가 처음 및 마지막에 확인한 정책과 저널 머리",
                   arm=arm,phase=phase,start_head=run["start"]["head"],end_head=run["end"]["head"])
        edge(root,"HAS_RUN",job)
        edge(job,"OPENED_WITH",policy(run["start"]["policySha256"],run["start"]["revision"]))
        edge(job,"CLOSED_WITH",policy(run["end"]["policySha256"],run["end"]["revision"]))
        for row in run["rows"]:
            sha = row["sha"]
            props = dict(arm=arm,source_sha256=sha,read_digest=row["policy"],read_revision=row["revision"],
                         branch=row["branch"],predicts_pass=row["prediction"]=="1",lower_trace=row["lowerTrace"],
                         upper_trace=row["upperTrace"],request_sha256=row["request"])
            key = arm+"-"+phase+"-"+str(row["ordinal"])
            if sha not in inputs:
                inside, partition = groups[sha]
                role = "INPUT" if partition == "audit" else "TRAIN_INPUT"
                inputs[sha] = node("input-"+sha,role,sha,"공개 원문에 두 구문 목표를 적용한 관측",source_sha256=sha,
                                   commonjs=oracles[sha]["commonjs"],module=oracles[sha]["module"],
                                   inside_template=inside,adaptation_partition=partition)
            if phase == "audit":
                uid = node(key,"READ",arm,"평가에서 실제 읽은 정책과 해당 하위 응답",**props)
                edge(uid,"AUDITED_INPUT",inputs[sha])
            else:
                uid = node(key,"UPDATE",arm,"실제 선택·관측·보상과 현재 정책의 다음 판본",
                           **props,next_revision=row["revision"]+1,reward=row["reward"],oracle=row["oracle"],observed_pass=row["observedPass"],
                           feedback_sha256=row["feedback"],next_digest=row["successor"],measurement_sha256=row["measurement"])
                edge(root,"HAS_FEEDBACK",uid)
                edge(uid,"TRAINED_INPUT",inputs[sha])
                edge(uid,"GENERATED",policy(row["successor"],row["revision"]+1))
            edge(uid,"USED",policy(row["policy"],row["revision"]))
            edge(job,"HAS_STEP",uid)
    return dict(schema_version="hswm-syntax-adaptation/v1",bundle_uid=root,status="MEASURED",
                nonclaim="NO_SHARED_W_WRITE_OR_LOWER_POLICY_RETRAINING",source_accessed_on="2026-12-09",
                artifact_bindings=[dict(path=str(path.relative_to(ROOT)),sha256=PIN),
                    dict(path=str((DIR/(TRAINING+".json")).relative_to(ROOT)),sha256=TRAINING),
                    dict(path=str((DIR/(NATURAL+".jsonld")).relative_to(ROOT)),sha256=NATURAL),
                    dict(path="_research/w_recovery_causality_v1/syntax-adaptation-protocol.md",sha256=PROTOCOL)],
                anchors=[dict(uid=PREVIOUS,name="상위 W의 구문 예측 대조",required_labels=["AbstractNode"])],
                nodes=nodes,relations=relations,expected_counts=dict(nodes=len(nodes),relations=len(relations),anchors=1))


if __name__ == "__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
