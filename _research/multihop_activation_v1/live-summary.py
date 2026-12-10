"""Produce a portable allowlisted receipt after the native offline checker has passed."""
import argparse
import hashlib
import json
from pathlib import Path


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def summarize(root, verified):
    plan, summary, access = [read(root / f) for f in ("plan.json", "summary.json", "access.json")]
    check = read(verified)
    pin = sha(root / "plan.json")
    if (not check["status"] == "PASS" or check["processEvidence"] != "MATCHED_PARENT_AND_CHILD"
            or access["planSha256"] != pin or check["unknownUsage"] != 0
            or check["terminalEvidence"]["criterionSha256"] != plan["terminalCriteria"]["sha256"]):
        raise ValueError("incomplete or mismatched verified experiment")
    if plan.get("feedbackProfile") != check.get("feedbackProfile"):
        raise ValueError("checked feedback profile differs from registered study")
    sources = {"source-id/v1":"AUTHORED_PER_HOP_REFERENCE_NOT_CAUSAL_CREDIT", "terminal-qualified/v1":"terminal-qualified/v1"}
    source = sources.get(plan.get("feedbackProfile", "source-id/v1"))
    if source is None:
        raise ValueError("unknown study feedback profile")
    scores = {(p["caseId"], arm): p[arm] for p in check["terminalEvidence"]["paired"]["cases"]
              for arm in ("frozen", "trained")}
    episodes, updates = [], []
    calls = tokens = 0
    for r in [*summary["rows"], *summary["restart"]["rows"]]:
        file = root / (r["arm"]+"-"+r["caseId"]+".json")
        saved = read(file)
        terminal = saved["result"]
        hops = []
        for hop in terminal["hops"]:
            calls += 1
            wire = read(root / f"wire-{calls}-response.json")
            data = hop["result"]
            if data["assessment"]["source"] != source:
                raise ValueError("native assessment source differs from registered feedback profile")
            trace = data["execution"]["trace"]
            select = data["execution"]["selection"]
            if (r["arm"], r["caseId"], plan["model"]) != (wire["arm"], wire["caseId"], wire["response"]["model"]):
                raise ValueError("wire identity or episode mismatch")
            usage = wire["response"]["usage"]["total_tokens"]
            tokens += usage
            key = select["policyKey"]
            step = dict(vertex=hop["stepKey"]["atomUid"], action=(hop["decision"] or {}).get("action"),
                        operator=select["candidateId"], policy_uid=key["atomUid"], revision=key["revisionId"],
                        policy_sha256=select["policyContent"]["sha256"], plan_sha256=trace["planSha256"],
                        trace_sha256=trace["traceContent"]["sha256"], wire_request=trace["transport"]["request"]["sha256"],
                        wire_response=trace["transport"]["response"]["sha256"], tokens=usage)
            hops.append(step)
            if data["proposal"] is not None:
                proposal, next_atom = data["proposal"], data["readback"]["atom"]
                if next_atom["key"] != proposal["policyKey"] or saved["mode"] != "TRAIN":
                    raise ValueError("admission is not bound to training")
                updates.append(dict(case_id=r["caseId"], policy_uid=key["atomUid"], prior=key["revisionId"],
                                    prior_sha256=step["policy_sha256"], successor=next_atom["key"]["revisionId"],
                                    successor_sha256=next_atom["content"]["sha256"], reward=data["assessment"]["reward"],
                                    outcome_sha256=proposal["outcomeContent"]["sha256"], trace_sha256=step["trace_sha256"]))
        item = dict(case_id=r["caseId"], arm=r["arm"], mode=saved["mode"], status=r["status"], correct=r["correct"],
                    traversal_sha256=terminal["receiptContent"]["sha256"], state_before=saved["before"],
                    state_after=saved["after"], hops=hops)
        if saved["mode"] == "AUDIT":
            s = scores[r["caseId"], r["arm"]]
            if (s["traversalSha256"] != item["traversal_sha256"] or s["scalarCorrect"] != r["correct"]
                    or s["terminalStatus"] != item["status"]):
                raise ValueError("qualified assessment is not for this execution")
            item.update(qualified=s["qualifiedCorrect"], reason=s["reason"], missing_fact_ids=s["missingFactIds"])
        episodes.append(item)
    if (calls, tokens, len(updates)) != (check["calls"], check["tokenSubtotal"], check["policyReuse"]["admissions"]):
        raise ValueError("wire, token or update total differs")
    return dict(schema="hswm-live-question-traversal/v1", scope=plan["claim"], model=plan["model"],
                checkpoint=plan["checkpoint"], plan_sha256=pin, checker_output_sha256=sha(verified),
                **({"presentation": plan["presentation"]} if "presentation" in plan else {}),
                runner_sha256=plan["runnerSha256"], criterion_sha256=plan["terminalCriteria"]["sha256"],
                calls=calls, tokens=tokens, process_evidence=check["processEvidence"], reuse=check["policyReuse"],
                scalar=check["terminalEvidence"]["paired"]["scalar"], qualified=check["terminalEvidence"]["paired"]["qualified"],
                test_cases=check["terminalEvidence"]["paired"]["total"], updates=updates, episodes=episodes,
                **({"feedback_profile":plan["feedbackProfile"]} if "feedbackProfile" in plan else {}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("private_root", type=Path)
    parser.add_argument("verified_check", type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.private_root, args.verified_check), ensure_ascii=False, indent=2))
