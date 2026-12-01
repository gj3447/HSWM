"""Run the seven bounded source reviews, or resume an interrupted run."""

import argparse
import json
import shutil
from hashlib import sha256
from pathlib import Path

from fulltext_review_evidence import load_lock, review_fulltext
from review_evidence_guards import missing_component, projection_only
from review_loop_engine import run_loop, verify_state
from review_resolution_graph import write_turtle
from source_endpoint_search import resolve_endpoint
from subclaim_scope_review import resolve_reviewed_subclaim

HERE = Path(__file__).resolve().parent
LOCAL = Path(".hswm-local")
PACKET = LOCAL / "refutation-alignment-20261201/verified-inputs.json"
PACKET_SHA = "d23a837a4c916db1ac2f41e1d4d3d4d2980bbdd5d173d39e951a4aed3643ca3a"
FULLTEXT = LOCAL / "fulltext-review-evidence-20261201"
LOCK = HERE / "fulltext-review-sources.v1.json"
FILES = (
    "review_resolution_loop.py",
    "review_loop_engine.py",
    "review_evidence_guards.py",
    "source_endpoint_search.py",
    "subclaim_scope_review.py",
    "subclaim_scope_annotations.v1.json",
    "fulltext_review_evidence.py",
    "fulltext-review-sources.v1.json",
    "review_resolution_graph.py",
    "review-resolution-shapes.ttl",
    "review-resolution-cases.rq",
    "review-resolution-protocol-20261201.md",
)
# These are the seven requested obligations from the existing review, not rules for unseen data.
TASKS = {
    "scifact-925-17077004": (
        "endpoint",
        "FOUND_OBSERVATIONAL_DEATH_ALONE",
        "해당 치료 코호트에서 사망 단독의 관찰 연관성",
    ),
    "scifact-542-19688024": (
        "subclaim",
        "OPPOSING_DIRECTION_IN_REVIEWED_SCOPE",
        "앞 절의 방향 반대. 후속 결과절의 조건은 미확정",
    ),
    "scifact-781-24338780": (
        "subclaim",
        "ONE_BRANCH_COUNTEREXAMPLE_ONLY",
        "한 대안의 반례. 다른 대안의 결과는 미측정",
    ),
    "scifact-1144-10071552": (
        "forecast",
        "CONDITIONAL_MODEL_EVIDENCE",
        "가정에 따른 모형 예측. 실현 효과는 미측정",
    ),
    "scifact-452-464511": (
        "fulltext",
        "FULLTEXT_FOUND_CONDITIONAL",
        "원 논문의 상태별 발현 관측. 해당 연구계에 한정",
    ),
    "scifact-798-8551160": (
        "fulltext",
        "FULLTEXT_FOUND_CONDITIONAL",
        "원 리뷰에 기술된 신경 말단의 조건부 기능적 중요성",
    ),
    "scifact-362-38587347": (
        "gap",
        "INSUFFICIENT_CITED_BASIS",
        "위치 관련 진술과 기전 미언급. 직접 반박은 보류",
    ),
}


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def file_sha(path):
    return sha256(path.read_bytes()).hexdigest()


class Study:
    def __init__(self, packet, artifact_root):
        raw = packet.read_bytes()
        if sha256(raw).hexdigest() != PACKET_SHA:
            raise ValueError("Unexpected historical input packet")
        p = json.loads(raw)
        self.inputs = p["inputs"]
        self.expected = p["expected"]
        self.rows = {uid: row for cohort in p["previous"].values() for uid, row in cohort.items()}
        self.artifact_root = artifact_root
        self.sources = {r["case_id"]: r for r in load_lock(LOCK)["cases"]}
        self.pins = {f: file_sha(HERE / f) for f in FILES}
        self.identity = sha256(encoded([PACKET_SHA, self.pins, TASKS])).hexdigest()

    def ready(self, stage, uid):
        if stage != "BASELINE" and TASKS[uid][0] == "fulltext":
            artifact = self.artifact_root / self.sources[uid]["artifact"]
            if not artifact.is_file():
                return "FULLTEXT_NOT_HYDRATED"
            if artifact.suffix == ".pdf" and not shutil.which("pdftotext"):
                return "PDF_TEXT_READER_MISSING"
        return None

    def resolve(self, uid, question, sentences, source_sha, prior):
        kind = TASKS[uid][0]
        cited = prior["certificate"]
        if kind == "endpoint":
            return resolve_endpoint(question, sentences, cited)
        if kind == "forecast":
            return projection_only(question, sentences, cited)
        if kind == "subclaim":
            return resolve_reviewed_subclaim(question, sentences, source_sha)
        if kind == "fulltext":
            return review_fulltext(uid, source_sha, LOCK, self.artifact_root)
        return missing_component(question, sentences, prior)

    def controls(self, uid, found, question, sentences, source_sha, original):
        kind = TASKS[uid][0]
        if kind == "endpoint":
            idx = found["measurement_index"]
            masked = list(sentences)
            masked[idx] = ""
            without = resolve_endpoint(question, masked, original["certificate"])
            ci = found["confidence_interval"]
            return {
                "REQUIRE_TARGET_ENDPOINT_AND_NULL_EXCLUSION": (
                    idx == 8
                    and found["comparison_context_index"] == 7
                    and found["hazard_ratio"] == 0.59
                    and (ci["lower"], ci["upper"]) == (0.44, 0.79)
                    and found["scope"]["causal_status"] == "NOT_ESTABLISHED"
                ),
                "REMOVE_SINGLE_ENDPOINT_MUST_HOLD": not without["status"].startswith("FOUND"),
            }
        if kind == "subclaim":
            altered = list(sentences)
            altered[found["indices"][0]] = "Changed observation."
            rejected = resolve_reviewed_subclaim(question, altered, source_sha)
            other_claim = resolve_reviewed_subclaim(question + " always", sentences, source_sha)
            parts = {part["id"]: part for part in found["evidence_parts"]}
            checks = {
                "CHANGED_EVIDENCE_REJECTED": rejected["status"] == "HOLD",
                "CHANGED_CLAIM_REJECTED": other_claim["status"] == "HOLD",
                "NO_AUTOMATIC_WHOLE_CLAIM": found["automatic_refutation"] is False
                and bool(found["remaining_conditions"]),
            }
            if found["conclusion"] == "ONE_BRANCH_COUNTEREXAMPLE_ONLY":
                checks["OTHER_BRANCH_UNTESTED"] = (
                    parts["branch-a"]["relation"] == "UNTESTED"
                    and parts["branch-a"]["citations"] == []
                    and parts["branch-b"]["relation"] == "COUNTEREXAMPLE_IN_SCOPE"
                    and parts["branch-b"]["citations"] == [2, 3]
                    and len(found["or_alternatives"]) == 2
                )
            else:
                checks["RESULT_CLAUSE_REMAINS_CONDITIONAL"] = (
                    parts["local-opposition"]["citations"] == [3]
                    and parts["result-clause"]["relation"] == "CONDITION_DEPENDENT"
                    and parts["result-clause"]["citations"] == []
                )
            return checks
        if kind == "fulltext":
            absent = review_fulltext(uid, source_sha, LOCK, self.artifact_root / "absent-negative-control")
            changed = review_fulltext(uid, "0" * 64, LOCK, self.artifact_root)
            return {
                "ABSTRACT_ONLY_CANNOT_CONFIRM_FULLTEXT": absent["status"] == "NOT_HYDRATED",
                "CHANGED_ABSTRACT_REJECTED": changed["status"] == "INPUT_ABSTRACT_MISMATCH",
                "FULLTEXT_LIMITS_RETAINED": bool(found["condition"]) and bool(found["not_established"]),
            }
        if kind == "forecast":
            masked = list(sentences)
            for i in found["indices"]:
                masked[i] = ""
            absent = projection_only(question, masked, original["certificate"])
            return {
                "WITHOUT_SCENARIO_NO_CONCLUSION": absent["status"].startswith("HOLD"),
                "NO_OBSERVED_POLICY_EFFECT": found["realizedEffect"] == "UNMEASURED_BY_THIS_ESTIMATE"
                and found["reportedDecreasePercent"] == 1.6,
            }
        terms = original["lexicallyAbsentGapTerms"]
        replaced = missing_component(question, [*sentences, " ".join(terms)], original)
        return {
            "MENTION_ALONE_CANNOT_ISSUE_REFUTATION": replaced["status"] == "HOLD_NO_VERIFIED_LITERAL_GAP",
            "ORIGINAL_NO_DIRECT_REFUTATION": found.get("automaticRefutation") is False
            and found["absentComponentCount"] > 0,
        }

    def perform(self, stage, uid, prior):
        original = self.rows[uid]
        question, sentences = self.inputs[uid]
        source_sha = original["sourceSha256"]
        kind, expected, scope = TASKS[uid]
        if stage == "BASELINE":
            citation = original["certificate"]
            claim_sha = sha256(question.encode()).hexdigest()
            matched = (
                self.expected[uid] == {"sourceSha256": source_sha, "questionSha256": claim_sha}
                and original["refutationStatus"] == "REVIEW_REQUIRED"
                and bool(citation)
                and len(citation) == len(set(citation))
                and all(type(i) is int and 0 <= i < len(sentences) for i in citation)
            )
            return {
                "ok": matched,
                "sourceSha256": source_sha,
                "analysisTrace": original["analysisTrace"],
                "judgeTrace": original["judgeTrace"],
                "historicalVerdict": original["historicalVerdict"],
                "originalIndices": original["certificate"],
                "priorRefutation": original["refutationStatus"],
                "questionSha256": sha256(question.encode()).hexdigest(),
                "task": kind,
            }
        if stage == "RESOLVE":
            found = self.resolve(uid, question, sentences, source_sha, original)
            status = found.get("conclusion", found["status"])
            return {"ok": status == expected, "observed": status, "scope": scope, "details": found}
        if stage == "CONTROL":
            resolved = prior["results"]["RESOLVE"]
            # A replayable result must still be reproducible with the same evidence at the decision boundary.
            fresh = self.resolve(uid, question, sentences, source_sha, original)
            checks = self.controls(uid, resolved["details"], question, sentences, source_sha, original)
            checks["SAME_SOURCE_READBACK"] = fresh == resolved["details"]
            return {"ok": all(checks.values()), "checks": checks}
        raise ValueError("Unknown stage")

    def graph_cases(self, state):
        output = {}
        for uid, case in state["cases"].items():
            if case["status"] != "VERIFIED":
                raise ValueError("Cannot export verified-only evidence before all cases have passed")
            steps = case["results"]
            baseline, resolved, guard = (steps[s] for s in ("BASELINE", "RESOLVE", "CONTROL"))
            info = resolved["details"]
            indexes = (
                info["scope"]["provenance_indexes"]
                if TASKS[uid][0] == "endpoint"
                else info.get("indices", [])
            )
            external = []
            if TASKS[uid][0] == "fulltext":
                row = self.sources[uid]
                external.append(
                    {
                        "url": row["source"]["public_url"],
                        "sha256": info["source_sha256"],
                        "locator": info["source_locator"]["value"],
                    }
                )
            output[uid] = {
                "sourceSha256": baseline["sourceSha256"],
                "historicalVerdict": baseline["historicalVerdict"],
                "originalIndices": baseline["originalIndices"],
                "newIndices": sorted(set(indexes) - set(baseline["originalIndices"])),
                "reviewDisposition": resolved["observed"],
                "scope": resolved["scope"],
                "externalSources": external,
                "negativeControl": ", ".join(sorted(guard["checks"])),
                "negativeControlPassed": guard["ok"],
                "terminalState": case["status"],
            }
        return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("run", "summary", "case", "graph", "receipt"))
    parser.add_argument("--packet", type=Path, default=PACKET)
    parser.add_argument("--artifacts", type=Path, default=FULLTEXT)
    parser.add_argument("--state", type=Path, default=LOCAL / "review-resolution-20261201/state.json")
    parser.add_argument("--steps", type=int)
    parser.add_argument("--case-id", choices=list(TASKS))
    args = parser.parse_args()
    if (args.command == "case") != bool(args.case_id) or (args.steps is not None and args.command != "run"):
        parser.error("Only case takes --case-id; only run takes --steps")
    study = Study(args.packet, args.artifacts)
    if args.command == "run":
        state = run_loop(
            args.state, study.identity, list(TASKS), study.perform, step_limit=args.steps, ready=study.ready
        )
    else:
        state = verify_state(args.state, study.identity, list(TASKS))
    summary = {
        "identity": study.identity,
        "status": state["status"],
        "used": state["used_budget"],
        "budget": state["total_budget"],
        "cases": {u: c["status"] for u, c in state["cases"].items()},
    }
    out = summary
    if args.command == "case":
        out = state["cases"][args.case_id]
    if args.command in ("graph", "receipt"):
        cases = study.graph_cases(state)
        graph = write_turtle(cases)
        if args.command == "graph":
            print(graph, end="")
            return
        out = {
            "schema": "hswm-reviewed-resolution-loop/v1",
            "summary": summary,
            "sourcePins": study.pins,
            "packetSha256": PACKET_SHA,
            "graphSha256": sha256(graph.encode()).hexdigest(),
            "outcomesSha256": sha256(encoded(state["cases"])).hexdigest(),
            "verifiedChecks": {
                uid: case["results"]["CONTROL"]["checks"] for uid, case in state["cases"].items()
            },
            "eventHeadSha256": state["events"][-1]["event_hash"],
            "transitions": [
                {
                    key: event[key]
                    for key in (
                        "sequence",
                        "uid",
                        "stage",
                        "kind",
                        "used_budget",
                        "reason",
                        "result_digest",
                        "previous_hash",
                        "event_hash",
                    )
                }
                for event in state["events"]
            ],
            "newModelCalls": 0,
            "trainWrites": 0,
        }
    print(json.dumps(out, ensure_ascii=False, sort_keys=True, indent=2))
    if args.command == "run" and state["status"] not in {"VERIFIED", "PAUSED_STEP_LIMIT"}:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
