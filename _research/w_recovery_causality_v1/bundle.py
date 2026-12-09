"""Project the bounded intervention receipts into the native HSWM workspace format."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PATH_RECEIPT = "evidence/hswm_w_causality_2026-12-09/f0ca05510074e1030b3702d086b7f40ac7ef3c9af7d02824abffb88787321b26.json"
PREDECESSOR = "ontology/development/HSWM_W_CAUSALITY_2026-12-09.v1.json"
BUNDLE = "ontology/development/HSWM_W_CAUSALITY_2026-12-09.v2.json"
PREVIOUS = "ontology/development/HSWM_W_EFFECT_2026-12-08.v1.json"
EVIDENCE = "evidence/hswm_w_causality_2026-12-09"
BASE = "sym:Concept:hswm-causality-20261209-"
ROOT_ID = "sym:AbstractNode:hswm-causality-20261209"
W_STATE = "sym:Concept:hswm-w-effect-20261208-tools-learned-state"


def project():
    nodes, relations, files = [], [], []

    def node(key, role, title, **props):
        uid = ROOT_ID if key == "" else BASE + key
        roles = {"CAUSAL_ROOT": "고정된 입력에서 처치를 바꾸고 결과를 관측한 연구들의 진입점",
                 "CAUSAL_SOURCE": "이 그래프에 투영한 원자료 파일과 SHA-256",
                 "CAUSAL_COHORT": "같은 과제·종점으로 짝지은 조건들의 범위",
                 "CAUSAL_ARM": "같은 입력에 적용된 처치 조건",
                 "CAUSAL_CONTRAST": "같은 사례에서 방향을 고정한 처치·대조 비교",
                 "CAUSAL_CASE": "처치와 대조에서 공유한 평가 단위",
                 "CAUSAL_READOUT": "한 사례와 한 조건에서 나온 출력",
                 "NATIVE_START": "보상 개입 전 두 경로의 공통 정책",
                 "NATIVE_FEEDBACK": "네이티브 실행에서 실제 관측한 행동과 보상",
                 "NATIVE_UPDATE_PAIR": "행동과 특징을 고정하고 관측 보상 또는 0을 적용한 갱신",
                 "PATH_VERTEX": "이 지점에서 선택 가능한 초기·학습 W의 반영 판본과 내용 지문",
                 "PATH_SUPPORT": "실제로 방문한 평가 문맥에서 초기·학습 W로 계산한 네이티브 선택",
                 "NATIVE_STATE": "네이티브 선택 함수가 소비한 종단 정책"}
        props.setdefault("claim_boundary", "FIXED_INPUT_CONTROLLED_REPLAY")
        nodes.append(dict(uid=uid, labels=["Concept", "AbstractNode"] if uid == ROOT_ID else ["Concept"],
                          properties=dict(standard_graph_role=role, name=title, authority_class="SECONDARY_AI",
                                          description=roles[role], projection_nonclaim="NO_POPULATION_OR_CANONICAL_EFFECT",
                                          **props)))
        return uid

    def edge(src, rel, dest):
        relations.append(dict(from_uid=src, type=rel, to_uid=dest, scope="WITHIN_RECORDED_INPUTS",
                              authority_class="SECONDARY_AI", status="RECORDED"))

    def source(key, name, path=None):
        path = path or f"{EVIDENCE}/{name}.json"
        raw = (ROOT / path).read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        files.append(dict(path=path, sha256=sha))
        return node(key, "CAUSAL_SOURCE", name, source_path=path, source_sha256=sha), json.loads(raw)

    root = node("", "CAUSAL_ROOT", "HSWM의 국소 개입과 결과", recorded_on="2026-12-09",
                claim_boundary="FIXED_INPUT_CONTROLLED_REPLAY", predecessor_bundle_path=PREDECESSOR,
                predecessor_bundle_sha256=hashlib.sha256((ROOT / PREDECESSOR).read_bytes()).hexdigest())
    rs, recovery = source("recovery-source", "recovery")
    ns, native = source("native-source", "native")
    arms_by_study = {}

    def cohort(key, title, source_uid, arms, **props):
        study = node(key, "CAUSAL_COHORT", title, study_id=key, **props)
        edge(root, "HAS_CONCEPT", study)
        edge(study, "HAS_SOURCE", source_uid)
        arm_ids = {}
        for name in arms:
            arm_ids[name] = node(f"{key}-{name}", "CAUSAL_ARM", name, arm=name)
            edge(arm_ids[name], "IN_STUDY", study)
        arms_by_study[study] = arm_ids
        return study

    def contrast(study, key, treatment, control):
        arm_ids = arms_by_study[study]
        uid = node(key, "CAUSAL_CONTRAST", f"{treatment} vs {control}",
                   treatment=treatment, control=control)
        edge(uid, "HAS_TREATMENT", arm_ids[treatment])
        edge(uid, "HAS_CONTROL", arm_ids[control])
        edge(uid, "IN_STUDY", study)
        return uid

    def observe(study, case_uid, key, rows):
        observations = {}
        for arm, props in rows:
            obs = node(f"{key}-{arm}", "CAUSAL_READOUT", arm, **props)
            edge(obs, "IN_STUDY", study)
            edge(obs, "USES_ARM", arms_by_study[study][arm])
            edge(obs, "ON_CASE", case_uid)
            observations[arm] = obs
        return observations

    for key, title, values, case_field in [
        ("judgment", "고정 응답의 개발 9문항", recovery["rows"], "case"),
        ("availability", "AIS 실행 수식어의 합성 짝", recovery["observation_pair"], "member"),
    ]:
        study = cohort(key, title, rs, ["baseline", "select", "guard", "both"], w_intervention=False,
                       endpoint="correct", scope="development" if key == "judgment" else "authored_pair")
        for pair in recovery["contrasts"]:
            contrast(study, f"{key}-{pair['treatment']}-vs-{pair['control']}", pair["treatment"], pair["control"])
        for case in sorted({r[case_field] for r in values}):
            name = key + "-" + case
            subset = [r for r in values if r[case_field] == case]
            if (len(subset) != 4 or {r["arm"] for r in subset} != set(arms_by_study[study])
                    or len({r["view_sha256"] for r in subset}) != 1):
                raise ValueError("incomplete or unpaired local inputs")
            raw_key = "response_sha256" if key == "judgment" else "raw_sha256"
            if len({r[raw_key] for r in subset}) != 1:
                raise ValueError("model response differs across interventions")
            case_uid = node(name, "CAUSAL_CASE", case, case_id=case, view_sha256=subset[0]["view_sha256"],
                            response_sha256=subset[0][raw_key])
            edge(case_uid, "IN_STUDY", study)
            observe(study, case_uid, name, [(r["arm"], dict(correct=r["correct"], branch=r["branch"],
                    reason=r.get("reason", r["action"]), output_sha256=r["output_sha256"])) for r in subset])
        if key == "availability":
            # Direction denotes the controlled replacement of a single run qualifier.
            edge(BASE+"availability-other", "TARGET_OBSERVATION_ADDED", BASE+"availability-target")

    study = cohort("native", "네이티브 보상 개입과 다음 도구 선택", ns,
                   ["observed", "masked", "rescued"], w_intervention=True, endpoint="candidate_id",
                   scope="fixed_training_actions_in_memory")
    contrast(study, "native-reward", "observed", "masked")
    contrast(study, "native-rescue", "rescued", "masked")
    predecessor = node("initial", "NATIVE_START", "공유 초기 W", state_sha256=native["initial_state"],
                       content_sha256=native["initial_content"], step=0,
                       observed_state=native["initial_state"], masked_state=native["initial_state"])
    edge(predecessor, "IN_STUDY", study)
    for u in native["updates"]:
        step = u["step"]
        feedback = node(f"feedback-{step}", "NATIVE_FEEDBACK", f"기록된 피드백 {step}",
                        outcome_sha256=u["observed_outcome"], reward=u["reward"], candidate=u["candidate"])
        update = node(f"update-{step}", "NATIVE_UPDATE_PAIR", f"갱신 {step}", step=step, parent_step=step-1,
                      masked_reward=0, masked_outcome=u["masked_outcome"],
                      observed_parent=u["observed_parent"], masked_parent=u["masked_parent"],
                      observed_state=u["observed_state"], masked_state=u["masked_state"])
        edge(update, "USED", feedback)
        edge(update, "PREVIOUS_STEP", predecessor)
        edge(update, "IN_STUDY", study)
        edge(feedback, "DERIVED_FROM", ns)
        predecessor = update
    states = {}
    for arm in arms_by_study[study]:
        state = node(f"state-{arm}", "NATIVE_STATE", arm, arm=arm, state_sha256=native[arm+"_state"])
        states[arm] = state
        edge(state, "IN_STUDY", study)
        edge(arms_by_study[study][arm], "USES_STATE", state)
        if arm != "rescued":
            edge(state, "WAS_GENERATED_BY", predecessor)
    edge(states["rescued"], "RESTORED_COEFFICIENTS_FROM", states["observed"])
    edge(states["rescued"], "PRESERVED_LINEAGE_FROM", states["masked"])
    edge(states["observed"], "REFERENCES", W_STATE)
    for r in native["choices"]:
        name = "native-" + r["case"]
        case_uid = node(name, "CAUSAL_CASE", r["case"], case_id=r["case"],
                        plan_sha256=r["plan_sha256"], archive_trace=r["trace_sha256"])
        edge(case_uid, "IN_STUDY", study)
        observe(study, case_uid, name, [(a, dict(candidate_id=r[a])) for a in arms_by_study[study]])
    path_source, trial = source("multihop-path-source", "multihop-path", PATH_RECEIPT)
    if files[-1]["sha256"] != Path(PATH_RECEIPT).stem:
        raise ValueError("multihop path receipt digest mismatch")
    study_dir = Path("_research/multihop_activation_v1")
    for filename, pin in {**trial["analysis_sources"], "path-policy-protocol.md": trial["protocol_sha256"]}.items():
        if filename not in ("path-policy.py", "path-policy.mjs", "path-policy-protocol.md"):
            raise ValueError("unknown intervention artifact")
        path = study_dir / filename
        if hashlib.sha256((ROOT / path).read_bytes()).hexdigest() != pin:
            raise ValueError(f"intervention artifact changed: {path}")
        files.append(dict(path=str(path), sha256=pin))
    path_study = cohort("multihop-path", "다섯 W 판본과 세 단계 연산자 선택", path_source,
                        [str(m) for m in range(32)], w_intervention=True, endpoint="operator_alignment",
                        protocol_commit=trial["protocol_commit"], selector_sha256=trial["selector_sha256"],
                        scope=trial["case_scope"])
    restart_source, restart = source("multihop-restart-source", "다단계 W 재개 기록",
                                     "_research/multihop_activation_v1/restart-audit.2026-12-09.jsonld")
    edge(path_source, "REFERENCES", restart_source)
    reused = {r["audit:atomUid"]: r for r in restart["audit:policyReads"]}
    arms = arms_by_study[path_study]
    vertices = {}
    for policy in trial["policies"]:
        name, bit = policy["vertex"], 1 << policy["bit"]
        vertex = node("path-vertex-" + name, "PATH_VERTEX", name, bit_value=bit,
                      initial_revision=policy["initial_revision"], initial_sha256=policy["initial_sha256"],
                      learned_revision=policy["learned_revision"], learned_sha256=policy["learned_sha256"])
        vertices[name] = vertex
        reopened = reused.get("policy:" + name)
        if reopened:
            if (reopened["audit:revision"], reopened["audit:contentSha256"]) != (policy["learned_revision"], policy["learned_sha256"]):
                raise ValueError("historical policy readback differs from intervention state")
            edge(vertex, "READ_BACK_IN", restart_source)
        edge(vertex, "IN_STUDY", path_study)
        for mask in range(32):
            if mask & bit:
                edge(arms[str(mask)], "LEARNED_AT", vertex)
            else:
                pair = contrast(path_study, f"path-pair-{mask}-to-{mask + bit}", str(mask + bit), str(mask))
                edge(pair, "CHANGES_VERTEX", vertex)
    for case in trial["cases"]:
        label = case["id"]
        case_id = node("path-case-" + label, "CAUSAL_CASE", label, case_id=label, signal=case["signal"],
                       target_operator=case["target"])
        edge(case_id, "IN_STUDY", path_study)
        for sup in (s for s in trial["supports"] if s["case"] == label):
            support = node(f"path-support-{label}-{sup['vertex']}-{sup['phase']}", "PATH_SUPPORT", sup["vertex"],
                           archive_phase=sup["phase"], plan_sha256=sup["plan_sha256"], step_sha256=sup["step_sha256"],
                           trace_sha256=sup["trace_sha256"], initial_choice=sup["initial"], learned_choice=sup["learned"])
            edge(support, "ON_CASE", case_id)
            edge(support, "AT_VERTEX", vertices[sup["vertex"]])
            edge(support, "DERIVED_FROM", path_source)
        paths = [r for r in trial["paths"] if r["case"] == label]
        if sorted(r["mask"] for r in paths) != list(range(32)):
            raise ValueError("incomplete factorial")
        observations = observe(path_study, case_id, "path-" + label, [
            (str(r["mask"]), dict(visited_vertices=" / ".join(r["vertices"]), selected_operators=" / ".join(r["choices"]),
                                  aligned=r["aligned"])) for r in paths])
        for r in paths:
            for rel, vertex_name in zip(("ENTRY_VERTEX", "MIDDLE_VERTEX", "LEAF_VERTEX"), r["vertices"], strict=True):
                edge(observations[str(r["mask"])], rel, vertices[vertex_name])

    previous = json.loads((ROOT / PREVIOUS).read_bytes())
    old = next(n for n in previous["nodes"] if n["uid"] == W_STATE)
    if old["properties"]["policy_sha256"] != native["observed_content"]:
        raise ValueError("previous W-effect anchor differs from observed policy")
    anchors = [dict(uid=W_STATE, name=old["properties"]["name"], required_labels=["Concept"])]
    return dict(schema_version="hswm-w-causality/v2", bundle_uid=root, status="MEASURED_LOCAL_INTERVENTIONS",
                nonclaim="NO_GENERALIZATION_OR_SHARED_CANON_WRITE", source_accessed_on="2026-12-09",
                authority_boundary="SECONDARY_AI. Fixed-action, fixed-output and scoped routing interventions.",
                artifact_bindings=files, expected_counts=dict(nodes=len(nodes), relations=len(relations), anchors=1),
                anchors=anchors, nodes=nodes, relations=relations)


if __name__ == "__main__":
    print(json.dumps(project(), ensure_ascii=False, indent=2))
