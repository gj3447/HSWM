"""Project the public JSON-LD experiment and role references into the native workspace."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PIN = "9c43e1ec69b3a32cbdf02b5cbdbe970d0153859aeac3b400d6c0270ffed7cc1c"
BUNDLE = "ontology/development/HSWM_W_SYNTAX_2026-12-09.v1.json"
ENTRY = "sym:AbstractNode:hswm-w-syntax-20261209"
PREFIX = "sym:Concept:hswm-w-syntax-20261209-"


def project():
    receipt = f"evidence/hswm_w_causality_2026-12-09/{PIN}.jsonld"
    raw = (ROOT / receipt).read_bytes()
    if hashlib.sha256(raw).hexdigest() != PIN:
        raise ValueError("Syntax receipt bytes differ")
    study = json.loads(raw)
    nodes, edges = [], []

    def node(key, role, title, description, **props):
        uid = PREFIX + key if key else ENTRY
        nodes.append(dict(uid=uid, labels=["Concept"] if key else ["Concept", "AbstractNode"],
                          properties=dict(name=title, description=description, standard_graph_role="SYNTAX_"+role,
                                          authority_class="SECONDARY_AI", claim_boundary="FIXED_15_SOURCES_AND_FIXED_ACTIONS",
                                          projection_nonclaim="NO_ADAPTATION_TO_NEW_GOAL_MEASURED", **props)))
        return uid

    def edge(a, relation, b):
        edges.append(dict(from_uid=a, type=relation, to_uid=b, scope="UPPER_W_SYNTAX_STUDY",
                          authority_class="SECONDARY_AI", status="RECORDED"))

    root = node("", "ROOT", "상위 W의 구문 예측 대조", "같은 예측에 검사 목표를 바꾸고, 고정 훈련 행동의 보상도 재배치한다.",
                node_version=study["nodeVersion"], checker_calls=study["checkerCalls"],
                model_calls=study["newModelCalls"], shared_writes=study["sharedWrites"])
    source = node("receipt", "RECEIPT", "공개 실험 영수증", "원래 예측과 새 구문 검사 결과의 바이트 지문",
                  source_path=receipt, source_sha256=PIN)
    cohort = study["cohort"]
    upper = node("upper", "POLICY", cohort["upperKey"]["atomUid"], "원 실험의 별도 평가 프로세스가 사용한 상위 정책",
                 revision=cohort["upperKey"]["revisionId"], journal_head=cohort["journalHead"])
    edge(root, "HAS_SOURCE", source)
    roles = [("son", "성자", "CRITERIA_OWNER"), ("spirit", "성령", "OBSERVATION_OWNER")]
    anchors = []
    for key, label, relation in roles:
        uid = "sym:Concept:hswm-bhgman-" + key
        anchors.append(dict(uid=uid, name=label, required_labels=["Concept"]))
        edge(root, relation, uid)
    lower = {}
    for key, p in cohort["lowerPolicies"].items():
        lower[key] = node("lower-"+key, "DELEGATE", key, "이 하위 정책이 원 실행에서 예측한 응답",
                          branch=key, policy_uid=p["policyKey"]["atomUid"], revision=p["policyKey"]["revisionId"],
                          journal_head=p["head"], evidence_sha256=p["evidenceSha256"])
    sources = {}
    checked = {r["source"]["@id"]: r for r in study["checks"]}
    for row in cohort["audit"]:
        observation = checked[row["@id"]]
        uid = node("case-"+row["sourceSha256"], "CASE", row["path"], "동일 바이트를 두 구문 목표에서 검사한 파일",
                   source_sha256=row["sourceSha256"], git_blob=row["gitBlobSha1"], commonjs=observation["commonjs"],
                   module=observation["module"], original_exit=row["observedExit"])
        sources[row["@id"]] = uid
        edge(uid, "DERIVED_FROM", source)
    for row in study["pairedForecasts"]:
        sha = row["source"]["@id"].split("source-")[-1]
        uid = node(row["arm"]+"-"+sha, "FORECAST", row["arm"], "두 검사 목표에 공통으로 사용한 보관 예측",
                   arm=row["arm"], predicts_pass=row["predictsPass"], source_sha256=sha, branch=row["branch"],
                   upper_trace=row["upperTrace"], lower_trace=row["lowerTrace"])
        edge(uid, "ON_CASE", sources[row["source"]["@id"]])
        edge(uid, "USED_DELEGATE", lower[row["branch"]])
        if row["arm"] == "learned":
            edge(uid, "READ_POLICY", upper)
    for row in cohort["training"]:
        uid = node("feedback-"+str(row["ordinal"]), "FEEDBACK", str(row["ordinal"]), "상위 정책이 소비한 사례별 보상",
                   ordinal=row["ordinal"], reward=row["reward"], previous_revision=row["priorRevision"],
                   source_sha256=row["sourceSha256"], outcome_sha256=row["outcomeSha256"], feedback_sha256=row["feedbackSha256"])
        edge(uid, "USED_DELEGATE", lower[row["branch"]])
        edge(upper, "TRAINED_ON", uid)
    for row in study["feedbackReplays"]:
        uid = node("replay-"+row["arm"], "REPLAY", row["arm"], "같은 훈련 행동에서 후속 위임과 정답을 재계산",
                   arm=row["arm"], reward_bits=row["rewardBits"] or "EMPTY", correct=row["correct"],
                   cases=row["cases"], route_active=row["routeActive"], route_template=row["routeTemplate"])
        edge(uid, "DERIVED_FROM", source)
    return dict(schema_version="hswm-w-syntax/v1", bundle_uid=root, status="MEASURED",
                nonclaim="NO_LIVE_ADAPTATION_OR_GENERAL_DOMAIN_TRANSFER", source_accessed_on="2026-12-09",
                artifact_bindings=[dict(path=receipt, sha256=PIN)], nodes=nodes, relations=edges, anchors=anchors,
                expected_counts=dict(nodes=len(nodes), relations=len(edges), anchors=len(anchors)))


if __name__ == "__main__":
    print(json.dumps(project(), ensure_ascii=False, indent=2))
