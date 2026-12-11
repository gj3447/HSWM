"""Independently rescore the raw decisions; seal or reread the local adversarial receipt."""
import argparse
import copy
import hashlib
import json
import math
import re
from collections import Counter
from pathlib import Path

from oracle import feb29

TARGET = "90ba3f110155994dc71cce6ba449999aa4e40c77"
PLAN = "8f12e2d2b907732a6670a4f892854a224857463f"
NS = "urn:hswm:contextual-forgetting-audit:"
PIN = re.compile(r"^[0-9a-f]{64}$")


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(obj):
    return hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True,
                                    separators=(",", ":")).encode()).hexdigest()


def different_run_keys(obj):
    if isinstance(obj, dict):
        return {k: different_run_keys(v) for k, v in obj.items() if k not in ("trace", "parent", "feedback")}
    if isinstance(obj, list):
        return [different_run_keys(v) for v in obj]
    return obj


def check(raw):
    require((raw["target"], raw["protocol"]) == (TARGET, PLAN), "wrong source pin")
    train, held = [1900, 2100, 2000, 2400], [1700, 1800, 1600, 2800]
    rare = [100, 200, 300, 500, 600, 700, 900, 1000, 1100, 1300, 1400, 1500, 2500, 2600, 2700, 3200]
    require([train, held, rare] == [raw["trainYears"], raw["holdYears"], raw["rareYears"]], "cohort mismatch")
    traces = set()
    def trace(pin):
        require(PIN.fullmatch(pin) and pin not in traces, "missing/duplicate trace")
        traces.add(pin)

    def pairs(items, years, repeat=False, wrong_grade=False):
        require([p["year"] for p in items] == years, "pair identity or order differs")
        outcomes = Counter()
        mismatches = 0
        for p in items:
            truth = feb29(p["year"])
            expected = str(1-int(truth)) if wrong_grade else truth
            require(p["expected"] == expected, "oracle mismatch")
            trials = p["trials"]
            left, right = trials
            require(left["parent"] == right["parent"] and PIN.fullmatch(left["parent"]), "different parents")
            require((left["arm"] == right["arm"]) == repeat, "different comparison type")
            for t in trials:
                trace(t["trace"])
                require(t["value"] in ("0","1") and t["score"] == int(t["value"] == p["expected"]), "stored grade mismatch")
            if p["proposed"] is not None:
                require(p["proposed"] == [t["score"] for t in trials], "proposal rewards differ")
            mismatches += left["value"] != right["value"]
            if not repeat:
                g = {t["arm"]: t["score"] for t in trials}
                outcomes[(g["legacy"], g["current"])] += 1
        if repeat:
            return {"pairs":len(items), "disagree":mismatches}
        return {"both": outcomes[1,1], "includedOnly": outcomes[1,0], "excludedOnly": outcomes[0,1],
                "neither": outcomes[0,0], "disagree": mismatches}

    stats, contrasts = set(), {}
    for world in ("correct", "inverted", "neutral"):
        part = raw["worlds"][world]
        obs = part["train"]
        require(obs["sequence"] == ["0"]*4 and obs["rewards"] == [int(y == "0") for y in map(feb29,train)], "training outcomes differ")
        require(math.isclose(obs["mean"], 0.4) and obs["chosen"] == "legacy", "unexpected chosen-only result")
        require(len(obs["trace"]) == 4 and PIN.fullmatch(obs["statisticsHash"]), "invalid training evidence")
        for v in obs["trace"]: trace(v)
        stats.add(obs["statisticsHash"])
        contrasts[world] = pairs(part["test"], held)
    require(len(stats) == 1, "numerical policy differs")
    nets = {w: (c["includedOnly"] - c["excludedOnly"])/len(held) for w,c in contrasts.items()}
    require(nets == {"correct":-0.5, "inverted":0.5, "neutral":0.0}, "hypothesized non-identification not reproduced")

    placebos = {}
    for world in ("stable-placebo", "order", "order-inverted"):
        for mode in ("repeat", "complement"):
            key = f"{world}/{mode}"
            require(all(p["proposed"] is not None for p in raw["placebo"][key]), "missing native evidence proposal")
            c = pairs(raw["placebo"][key], held, mode=="repeat")
            require(c["disagree"] == (0 if world=="stable-placebo" else 4), "placebo control mismatch")
            if mode == "complement":
                require(c["includedOnly"]-c["excludedOnly"] == {"order":4,"order-inverted":-4,"stable-placebo":0}[world], "order artifact absent")
            placebos[key] = c
    wrong = pairs(raw["falseLabels"],held,wrong_grade=True)
    require(all(p["proposed"] is not None for p in raw["falseLabels"]) and wrong["includedOnly"]-wrong["excludedOnly"]==2, "wrong-label control mismatch")
    protected = pairs(raw["rare"], rare)
    require((protected["includedOnly"],protected["excludedOnly"]) == (15,1), "rare exception fixture differs")
    protected_case = {t["arm"]:t["score"] for t in raw["rare"][-1]["trials"]}
    require(protected_case == {"legacy":0, "current":1}, "protected exception not checked")

    for ctx, group in raw["labels"].items():
        require(group["unregistered"]=="ACTIVATION_INVALID" and len(group["updates"])==2, "unknown context not rejected")
        require(all(PIN.fullmatch(e["feedback"]) for e in group["updates"]), "missing admitted feedback")
        require(group["archiveHeldCorrect"] == int(ctx=="modern") and
                math.isclose(group["archive"]["means"]["legacy"],2/3 if ctx=="modern" else 2/5), "context contamination differs")
    require(set(raw["labels"]) == {"modern","archive"},"missing label control")
    reversal = {}
    for method in ("greedy","paired"):
        part = raw["recovery"][method]
        rounds = part["training"]["rounds"]
        require(len(rounds)==8 and len(part["test"])==8, "return cohort missing")
        old = 0
        for i, r in enumerate(rounds, 1):
            require(r["rev"]==8+i*(2 if method=="greedy" else 1) and len(r["actions"])==2, "budget or revision differs")
            for a in r["actions"]:
                trace(a["trace"])
                old += a["arm"]=="legacy"
                require(a["score"]==int(a["arm"]=="legacy" or i%4!=0), "reversal training oracle differs")
        initial_return = next((i for i,r in enumerate(rounds,1) if r["next"]["arm"]=="legacy"),None)
        require(initial_return==part["training"]["firstLegacy"],"unsubstantiated reactivation")
        for i,t in enumerate(part["test"]):
            trace(t["trace"])
            require(t["score"]==int(t["arm"]=="legacy" or i%4!=1), "return holdout oracle differs")
        reversal[method]={"firstReturn":initial_return,"legacyCalls":old,"correct":sum(t["score"] for t in part["test"])}
    require(reversal["greedy"]=={"firstReturn":None,"legacyCalls":0,"correct":6} and
            reversal["paired"]["legacyCalls"]==8 and reversal["paired"]["correct"]==8 and reversal["paired"]["firstReturn"] is not None,
            "bounded recovery counterexample not reproduced")
    return {"worlds":contrasts,"delta":nets,"placebo":placebos,"rare":protected,"wrongLabel":wrong,"reversal":reversal}


def findings(summary):
    rows = [
        ("credit","BLOCK","선택 후보의 평균만으로 규칙의 기여 방향을 식별",summary["delta"]),
        ("order","BLOCK","실행 순서 효과가 있는 짝 비교를 인과 근거로 채택",summary["placebo"]),
        ("oracle","BLOCK","네이티브 제안 생성으로 외부 정답의 참을 보증",summary["wrongLabel"]),
        ("exception","BLOCK","전체 성공률 증가로 필수 예외 보존을 판정",summary["rare"]),
        ("context","BLOCK","등록된 문맥 이름의 유효성으로 적용 문맥 정합성을 보증",{"correctlyLabeled":1,"mislabeled":0}),
        ("return","BLOCK","활용만으로 16회 안에 유익한 규칙을 자동 복원",summary["reversal"]),
    ]
    return [{"@id":NS+k,"@type":"Finding","decision":decision,"claim":claim,"measurement":measurement}
            for k,decision,claim,measurement in rows]


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("input",type=Path)
    p.add_argument("--repeat",type=Path)
    p.add_argument("--seal",type=Path)
    args=p.parse_args()
    value=json.loads(args.input.read_bytes())
    raw=value.get("observations",value)
    result=check(raw)
    expected_findings=findings(result)
    if "observations" in value:
        require(digest(raw)==value["observationsSha256"] and value["finding"]==expected_findings, "sealed receipt differs")
    if args.repeat:
        other=json.loads(args.repeat.read_bytes())
        require(result==check(other) and different_run_keys(raw)==different_run_keys(other), "two native runs differ")
        require(raw["worlds"]["correct"]["train"]["trace"]!=other["worlds"]["correct"]["train"]["trace"], "same execution reused")
    for kind in ("grade","reused-trace","missing-exception","incomplete-pair"):
        bad=copy.deepcopy(raw)
        trials=bad["worlds"]["correct"]["test"][0]["trials"]
        if kind=="grade": trials[0]["score"]=1-trials[0]["score"]
        elif kind=="reused-trace": trials[1]["trace"]=trials[0]["trace"]
        elif kind=="missing-exception": bad["rare"].pop()
        else: trials.pop()
        try: check(bad)
        except ValueError: pass
        else: raise ValueError("checker accepted mutation "+kind)
    if args.seal:
        require(args.repeat is not None, "seal only after a second run")
        receipt={"@context":{"@vocab":NS,"observations":{"@type":"@json"},"measurement":{"@type":"@json"}},
                 "@id":NS+"receipt-20261211","@type":"AdversarialReceipt","scope":"ISOLATED_NATIVE_DETERMINISTIC",
                 "independence":"single author; independent calendar API for labels; fresh-process replication",
                 "observationsSha256":digest(raw),"finding":expected_findings,"observations":raw}
        with args.seal.open("x",encoding="utf-8") as f:
            json.dump(receipt,f,ensure_ascii=False,indent=2)
            f.write("\n")
    print(json.dumps(result,ensure_ascii=False))


if __name__=="__main__":
    main()
