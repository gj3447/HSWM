"""Bind each replayed operator selection to the live hop and admitted W used in the published experiment."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = Path("evidence/hswm_live_w_2026-12-09")
PRIMARY = Path("ontology/development/HSWM_LIVE_W_2026-12-09.v1.json")
BASE = "sym:Concept:hswm-evidence-selection-"
TOP = "sym:AbstractNode:hswm-evidence-selection"
SCOPE = "FIXED_QUESTION_ROOT_OPERATOR_REPLAY"


def project(pin):
    def digest(path):
        return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()

    source = EVIDENCE / (pin + ".jsonld")
    assert digest(source) == pin
    data = json.loads((ROOT / source).read_bytes())
    ref = json.loads((ROOT / PRIMARY).read_bytes())
    owners = {n["uid"]: n for n in ref["nodes"]}
    nodes, edges, anchors = [], [], {}

    descriptions = {"REPLAY": "실제 두 훈련 결과로 재현한 정책을 세 평가 질문에서 다시 읽은 대조",
                    "CONDITION": "정책 판본과 탐색 보너스를 고정한 세 질문의 선택 점수 범위",
                    "CONTRAST": "같은 질문에서 판본 또는 선택 모드 하나를 바꾼 짝 비교",
                    "SELECTION": "당시 네이티브 선택과 조립 코드가 이 조건에서 만든 연산자와 프롬프트 지문"}

    def node(uid, name, role, **props):
        nodes.append(dict(uid=uid, labels=["AbstractNode", "Concept"] if uid == TOP else ["Concept"],
                          properties=dict(name=name, description=descriptions[role], standard_graph_role="ENTRY_" + role, authority_class="SECONDARY_AI",
                                          claim_boundary=SCOPE, projection_nonclaim="UNOBSERVED_ALTERNATE_MODEL_RESPONSE", **props)))
        return uid

    def edge(a, relation, b):
        edges.append(dict(from_uid=a, type=relation, to_uid=b, scope=SCOPE, authority_class="SECONDARY_AI", status="RECORDED"))

    root = node(TOP, "세 평가 질문에서 진입 W와 선택 모드의 효과", "REPLAY", source_path=str(source), source_sha256=pin,
                new_model_calls=data["newModelCalls"], shared_writes=data["sharedWrites"], selector_sha256=data["selectorSha256"])
    for condition in data["conditions"]:
        arm, mode = condition["arm"], condition["mode"]
        key = BASE + arm + "-" + mode.lower()
        node(key, arm + " " + mode, "CONDITION", policy_arm=arm, selection_mode=mode,
             mean_gap_min=condition["meanGapMin"], mean_gap_max=condition["meanGapMax"],
             score_gap_min=condition["scoreGapMin"], score_gap_max=condition["scoreGapMax"])
        edge(root, "HAS_CONDITION", key)
    for c in data["contrasts"]:
        a, b = c["controlArm"], c["treatmentArm"]
        m, n = c["controlMode"], c["treatmentMode"]
        assert (a == b) != (m == n)
        control, treatment = a + "-" + m.lower(), b + "-" + n.lower()
        pair = node(BASE + control + "-to-" + treatment, control + " → " + treatment, "CONTRAST",
                    intervention="POLICY_REVISION" if m == n else "SELECTION_MODE")
        edge(root, "HAS_CONTRAST", pair)
        edge(pair, "HAS_CONTROL", BASE + control)
        edge(pair, "HAS_TREATMENT", BASE + treatment)
    cases = set()
    for row in data["selections"]:
        uid = row["prov:wasDerivedFrom"]["@id"].removeprefix("urn:hswm:kg:node:")
        original = owners[uid]["properties"]
        assert original["standard_graph_role"] == "LIVE_HOP" and original["trace_sha256"] == row["originalTraceSha256"]
        assert (original["policy_digest"], original["policy_revision"]) == (row["policySha256"], row["revision"])
        anchors[uid] = dict(uid=uid, name=original["name"], required_labels=["Concept"])
        cid, arm, mode = row["caseId"], row["arm"], row["mode"]
        assert (cid, arm, mode) not in cases
        cases.add((cid, arm, mode))
        choice = node(BASE + cid + "-" + arm + "-" + mode.lower(), cid + " " + arm + " " + mode, "SELECTION",
                      case_id=cid, policy_arm=arm, candidate=row["candidate"], policy_digest=row["policySha256"], policy_revision=row["revision"],
                      feature_sha256=row["featureSha256"], scope_sha256=row["scopeSha256"], scores_sha256=row["scoreSha256"],
                      prompt_sha256=row["promptSha256"], trace_sha256=row["originalTraceSha256"])
        edge(choice, "IN_CONDITION", BASE + arm + "-" + mode.lower())
        edge(choice, "DERIVED_FROM", uid)
    assert len(cases) == 12 and len(anchors) == 6
    files = [source, Path("_research/multihop_activation_v1/evidence-selection-protocol.md"),
             Path("_research/multihop_activation_v1/evidence-selection.mjs"), Path("_research/multihop_activation_v1/evidence-selection.py")]
    assert digest(files[1]) == data["protocolSha256"]
    return dict(schema_version="hswm-evidence-entry-selection/v1", bundle_uid=TOP,
                status="COMPLETED_BOUNDED_REPLAY", nonclaim="NO_NEW_RESPONSE_OR_ANSWER_EFFECT", source_accessed_on="2026-12-10",
                artifact_bindings=[dict(path=str(p), sha256=digest(p)) for p in files],
                expected_counts=dict(nodes=len(nodes), anchors=len(anchors), relations=len(edges)),
                nodes=nodes, anchors=list(anchors.values()), relations=edges)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt_sha256")
    args = parser.parse_args()
    if len(args.receipt_sha256) != 64 or any(ch not in "0123456789abcdef" for ch in args.receipt_sha256):
        parser.error("expected a SHA-256 digest")
    print(json.dumps(project(args.receipt_sha256), ensure_ascii=False, indent=2, allow_nan=False))
