"""Project paired goal outcomes and source-specific policy use without duplicating raw traces."""
import json

from goal_conditioning import CONTEXT, DIR, GOALS, IMPORTS, INVENTORY, NATURAL, PROTOCOL, TRAINING, pinned
from syntax_adaptation_data import ROOT

PIN="e6a88583a17b9bf5127189aaf4ea732dedc6e3e4c96bc473cdefaf8ff687f100"
BUNDLE="ontology/development/HSWM_GOAL_CONDITIONING_2026-12-10.v1.json"
PREFIX="sym:Concept:hswm-goal-condition-"
ENTRY="sym:AbstractNode:hswm-goal-condition-20261210"


def project():
    path=DIR/(PIN+".jsonld")
    d=pinned(path,PIN)
    nodes,relations=[],[]
    def node(key,role,name,description,**props):
        uid=PREFIX+key if key else ENTRY
        nodes.append(dict(uid=uid,labels=["Concept"] if key else ["AbstractNode","Concept"],
            properties=dict(name=name,description=description,standard_graph_role="GOAL_"+role,authority_class="SECONDARY_AI",
            claim_boundary="PAIRED_PARSER_GOALS_KNOWN_LOWER_FORECASTS",projection_nonclaim="NO_GENERAL_NATURAL_DOMAIN_TRANSFER",**props)))
        return uid
    def edge(a,r,b):
        relations.append(dict(from_uid=a,type=r,to_uid=b,scope="REQUEST_GOAL_INTERVENTION",authority_class="SECONDARY_AI",status="RECORDED"))
    root=node("","ROOT","한 상위 W의 목표별 위임","동일 파일의 CommonJS·ES 모듈 목표를 함께 채점",
              source_path=str(path.relative_to(ROOT)),source_sha256=PIN,model_calls=d["modelCalls"],shared_writes=d["sharedWrites"])
    groups={g:node("group-"+g,"COHORT",g,"사전에 구분한 원문 집합",cohort=g) for g in
            ("import","import-context","import-fixed","previous-export","previous-node")}
    criterion=node("criteria","CRITERION","두 목표를 모두 맞힌 파일","새 import 파일에서 목표 은폐 및 훈련 기준선과 비교",
                   treatment="aware",control="masked",fixed_arm="goal-fixed",expected_cases=10,minimum_gains=1,maximum_losses=0,
                   source_sha256=PROTOCOL,source_path="_research/w_recovery_causality_v1/goal-conditioning-protocol.md")
    edge(root,"USES_GOAL_CRITERION",criterion);edge(criterion,"ON_GOAL_COHORT",groups["import"])
    son,spirit=["sym:Concept:hswm-bhgman-"+x for x in ("son","spirit")]
    edge(criterion,"OWNED_BY",son);edge(root,"OBSERVED_BY",spirit)
    runs={(r["arm"],r["block"]):r for r in d["runs"]}
    cases={};training={};states={}
    def policy(sha,rev):
        if sha not in states:states[sha]=node("w-"+sha,"POLICY",f"upper r{rev}","읽거나 반영한 상위 정책",revision=rev,policy_sha256=sha)
        return states[sha]
    for item in d["inputs"]:
        sha=item["sha"];group=item["partition"]
        if group not in groups:
            training[sha]=node("source-"+sha,"TRAIN_FILE",sha,"훈련 파일의 두 독립 구문 관측",source_sha256=sha,
                               commonjs=item["commonjs"],module=item["module"],partition=group)
            continue
        uid=node("file-"+sha,"FILE",sha,"동일 원문에서 독립 검사한 두 목표",source_sha256=sha,commonjs=item["commonjs"],
                 module=item["module"],recording_sha256=item["recording"],export_bit=item["exportInCjs"])
        cases[sha]=uid;edge(uid,"IN_GOAL_COHORT",groups[group])
        if group=="import":edge(uid,"IN_GOAL_COHORT",groups["import-context" if item["recording"]==CONTEXT else "import-fixed"])
        for arm in ("goal-fixed","bias","contextual"):
            bc,bm=(d["baselines"][g]["branch"] if arm=="goal-fixed" else arm for g in GOALS)
            baseline=node(arm+"-"+sha,"FIXED",arm,"정해진 동일 하위 예측의 목표별 위임",goal_arm=arm,cjs_branch=bc,esm_branch=bm,
                          cjs_prediction=item[bc],esm_prediction=item[bm])
            edge(baseline,"ON_GOAL_FILE",uid)
    for run in d["runs"]:
        arm,block=run["arm"],run["block"]; start,end=run["start"],run["end"]
        job=node(arm+"-"+block,"RUN",arm+" "+block,"네이티브 프로세스가 읽은 처음·마지막 정책",goal_arm=arm,phase=run["phase"],
                 start_head=start["head"],end_head=end["head"])
        edge(root,"HAS_GOAL_RUN",job);edge(job,"OPENED_WITH",policy(start["policySha256"],start["revision"]))
        edge(job,"CLOSED_WITH",policy(end["policySha256"],end["revision"]))
        if run["phase"]=="audit":continue
        for row in run["rows"]:
            rev=row["revision"]
            uid=node(arm+"-update-"+str(rev),"UPDATE",arm,"목표 사건의 관측 보상에 결속된 반영",goal_arm=arm,
                     requested_goal=row["requestedGoal"],goal_code=row["values"][-1],source_sha256=row["sha"],
                     observed_pass=row["observedPass"],feedback_sha256=row["feedback"],measurement_sha256=row["measurement"],
                     prior_digest=row["policy"],next_digest=row["successor"],
                     **{s["branch"]+"_reward":s["reward"] for s in row.get("slots",[])})
            edge(uid,"TRAINED_GOAL_FILE",training[row["sha"]])
            edge(root,"HAS_GOAL_UPDATE",uid);edge(job,"HAS_STEP",uid);edge(uid,"PRIOR_GOAL_POLICY",policy(row["policy"],rev))
            edge(uid,"NEXT_GOAL_POLICY",policy(row["successor"],rev+1))
    for arm in ("aware","masked"):
        c,m=[runs[arm,g] for g in GOALS]
        if not c["start"]==m["start"]==c["end"]==m["end"]:raise ValueError("Two goals did not read the same W")
        for a,b in zip(c["rows"],m["rows"],strict=True):
            if (a["sha"],a["policy"])!=(b["sha"],b["policy"]):raise ValueError("Unpaired read")
            sha=a["sha"];uid=node(arm+"-"+sha,"READ",arm,"동일 정책을 두 목표에서 읽은 실제 추적 쌍",goal_arm=arm,
                source_sha256=sha,cjs_prediction=a["prediction"]=="1",esm_prediction=b["prediction"]=="1",cjs_code=a["values"][-1],
                esm_code=b["values"][-1],cjs_branch=a["branch"],esm_branch=b["branch"],cjs_request=a["request"],esm_request=b["request"],
                cjs_trace=a["upperTrace"],esm_trace=b["upperTrace"],opened_head=c["start"]["head"],read_digest=a["policy"])
            edge(root,"HAS_GOAL_READ",uid);edge(uid,"ON_GOAL_FILE",cases[sha]);edge(uid,"READ_GOAL_POLICY",policy(a["policy"],a["revision"]))
    files=[dict(path=str((DIR/(p+suffix)).relative_to(ROOT)),sha256=p) for p,suffix in (
        (PIN,".jsonld"),(IMPORTS,".json"),(INVENTORY,".json"),(TRAINING,".json"),(NATURAL,".jsonld"))]
    files.append(dict(path="_research/w_recovery_causality_v1/goal-conditioning-protocol.md",sha256=PROTOCOL))
    return dict(schema_version="hswm-goal-conditioning/v1",bundle_uid=root,status="MEASURED",nonclaim="NO_GENERAL_DOMAIN_TRANSFER",
        source_accessed_on="2026-12-10",artifact_bindings=files,nodes=nodes,relations=relations,
        anchors=[dict(uid=son,name="성자",required_labels=["Concept"]),dict(uid=spirit,name="성령",required_labels=["Concept"])],
        expected_counts=dict(nodes=len(nodes),relations=len(relations),anchors=2))


if __name__=="__main__":
    print(json.dumps(project(),ensure_ascii=False,indent=2))
