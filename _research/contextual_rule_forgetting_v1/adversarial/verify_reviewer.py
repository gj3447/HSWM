"""두 새 판정기 실행과 저장된 후보 권고를 독립 달력 정답으로 검산한다."""
import argparse
import json
import math
from pathlib import Path

from oracle import feb29
from verify import digest, require, PIN

NS = "urn:hswm:contextual-forgetting-audit:reviewer:"


def check(data):
    require(data["target"]=="d9f7ae1eb6697fe3347959bdfc8ceff6d2f77341" and
            data["protocol"]=="d5c118a31f7b9c1965508507c1445568847a3c2a" and
            data["canonicalWritesDuringReviews"]==0, "wrong target, protocol or write")
    unique=set()
    counted={}
    for env, pairs in data["runs"].items():
        require([p["year"] for p in pairs]==list(range(2000,2016)), "missing case")
        effects=[]
        repeats=0
        for p in pairs:
            truth=feb29(p["year"])
            require(truth==p["expected"], "false oracle")
            for mode in ("complement","repeat"):
                trials=p[mode]
                require(len(trials)==2, "incomplete pair")
                require([t["arm"] for t in trials]==(["include","exclude"] if mode=="complement" else ["include","include"]), "wrong exposure")
                for t in trials:
                    require(t["bit"] in ("0","1") and PIN.fullmatch(t["trace"]) and t["trace"] not in unique, "invalid trace or response")
                    unique.add(t["trace"])
                if mode=="repeat": repeats+=trials[0]["bit"]!=trials[1]["bit"]
                else: effects.append(int(trials[0]["bit"]==truth)-int(trials[1]["bit"]==truth))
        require(repeats==(16 if env in ("first-wins","second-wins") else 0), "wrong placebo oracle")
        counted[env]=(effects,repeats)
    expected = {
        ("stable","ordinary"):("HOLD","INTERVAL_OVERLAPS_MARGIN"),
        ("first-wins","ordinary"):("STRENGTHEN_CANDIDATE","POSITIVE_PAIRED_EFFECT"),
        ("second-wins","ordinary"):("WEAKEN_CANDIDATE","NEGATIVE_PAIRED_EFFECT"),
        ("first-wins","missing"):("HOLD","MISSING_PAIR"),
        ("first-wins","grouped"):("HOLD","INTERVAL_OVERLAPS_MARGIN"),
        ("protected","ordinary"):("STRENGTHEN_CANDIDATE","POSITIVE_PAIRED_EFFECT"),
        ("protected","protected"):("HOLD","PROTECTED_INCLUSION_FAILED")}
    summaries=[]
    seen=set()
    for d in data["decisions"]:
        key=d["env"],d["variant"]
        require(key in expected and key not in seen and (d["decision"],d["reason"])==expected[key], "unexpected review")
        seen.add(key)
        effects,repeats=counted[d["env"]]
        vals=effects[1:] if d["variant"]=="missing" else effects
        n=len(vals); groups=1 if d["variant"]=="grouped" else n
        delta=sum(vals)/n;rad=math.sqrt(2*math.log(40)/groups)
        require(d["groups"]==groups and d["completePairs"]==n and d["missingPairs"]==16-n and
                math.isclose(delta,d["delta"]) and math.isclose(max(-1,delta-rad),d["lower"]) and
                math.isclose(min(1,delta+rad),d["upper"]), "recomputed interval mismatch")
        require(d["protocol"]==data["registered"]["ordinary" if d["variant"]=="missing" else d["variant"]], "unregistered protocol")
        summaries.append({"@id":NS+"-".join(key),"@type":"ReviewObservation","condition":"/".join(key),
                          "outcome":d["decision"],"delta":delta,"repeatDisagreements":repeats,"comparedPairs":n})
    require(seen==set(expected),"incomplete review conditions")
    return summaries


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("input",type=Path)
    p.add_argument("--repeat",type=Path)
    p.add_argument("--seal",type=Path)
    args=p.parse_args()
    obj=json.loads(args.input.read_bytes());raw=obj.get("observations",obj)
    rows=check(raw)
    if "observations" in obj:
        require(obj["finding"]==rows and obj["rawSha256"]==digest(raw),"receipt mismatch")
    if args.repeat:
        other=json.loads(args.repeat.read_bytes())
        require(check(other)==rows and other["registered"]==raw["registered"],"second trial differs")
        require(raw["runs"]["stable"][0]["repeat"][0]["trace"]!=other["runs"]["stable"][0]["repeat"][0]["trace"],"same trial")
    if args.seal:
        require(args.repeat is not None,"missing replication")
        receipt={"@context":{"@vocab":NS,"observations":{"@type":"@json"}},"@id":NS+"receipt","@type":"AdversarialReceipt",
                 "rawSha256":digest(raw),"finding":rows,"observations":raw}
        with args.seal.open("x",encoding="utf-8") as f:
            json.dump(receipt,f,ensure_ascii=False,indent=2);f.write("\n")
    print(f"{len(rows)}개 판정·구간, 64개 같은 후보 반복 쌍 검산")


if __name__=="__main__":
    main()
