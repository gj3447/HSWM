"""Project the recorded Test262 delegate outputs and remeasure the syntax oracle on exact bytes."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.request import urlopen

from syntax_goal import NODE_REV, digest, dumps, evaluate, need, source_bytes

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "evidence/hswm_w_causality_2026-12-09"
NATURAL = "9c43e1ec69b3a32cbdf02b5cbdbe970d0153859aeac3b400d6c0270ffed7cc1c"
PARSED = "3d580d9a85507ffbb26d6c28e3a11656fa0cf4e1be34168f401c2643a1d5b421"
TEST262 = "ebf6ae620a0f292b4845cd4099cb9096735e64ae"
PROTOCOL = "d1eed754299a3a2bb8913ef3e841b61d0d3333cdeb953c56671a6ccdac513e2b"


def pinned(path, sha):
    raw = path.read_bytes()
    need(digest(raw) == sha, f"Wrong source bytes for {path.name}")
    return json.loads(raw)


def extract(path):
    report = pinned(path, PARSED)
    exe, manifest = report["execution"], report["manifest"]
    manifest_pin = digest((json.dumps(manifest, ensure_ascii=False, separators=(",", ":"))+"\n").encode())
    need(report["originRevision"] == "0ba09721a8cd393e5fb3f427d39850cfa3ee12ad"
         and manifest["revision"] == TEST262 and manifest["repository"] == "tc39/test262"
         and manifest_pin == report["manifestSha256"] == exe["manifestSha256"], "Previous cohort differs")
    need(len(manifest["cases"]) == 24 and len(exe["trained"]["observed"]) == 8
         and all(len(exe["checked"][k]) == 16 for k in ("fixed", "fixedContextual")), "Incomplete cohort")
    result = []
    for i, case in enumerate(manifest["cases"]):
        origin = case["origin"]
        warm = i < 8
        need(case["partition"] == ("TRAIN" if warm else "AUDIT") and case["goal"] == "CJS"
             and case["group"] == "cjs-export" and case["variant"] == ("active", "template")[i % 2],
             "Wrong upper source or features")
        rows = [exe["trained"]["observed"][i]] if warm else [exe["checked"][arm][i-8] for arm in ("fixed", "fixedContextual")]
        forecasts = {}
        for j, row in enumerate(rows):
            lower = row["lower"]
            branch = lower["branch"]
            binding = exe["lower"][branch]
            need((warm or branch == ("bias", "contextual")[j]) and row["id"] == f"sealed-{i}.cjs"
                 and (row["policyKey"] == {**exe["trained"]["trained"], "revisionId": i} if warm else row["policyKey"] is None)
                 and row["sourceSha256"] == lower["sourceSha256"] == case["sourceSha256"]
                 and lower["journalHeadSha256"] == binding["head"] and lower["evidenceSha256"] == binding["evidenceSha256"]
                 and lower["policyKey"] == binding["policyKey"] and lower["owner"] == binding["owner"], "Wrong delegate")
            need(row["prediction"] == lower["prediction"] and row["prediction"] in ("0", "1")
                 and row["exit"] in (0, 1) and row["correct"] == ((row["prediction"] == "1") == (row["exit"] == 0)),
                 "Wrong prediction")
            forecasts[branch] = dict(prediction=row["prediction"], trace=lower["traceSha256"], upperTrace=row["upperTraceSha256"])
        need(all(row["exit"] == rows[0]["exit"] for row in rows), "Inconsistent oracle")
        result.append(dict(sha=case["sourceSha256"], size=case["bytes"], blob=case["gitBlobSha1"],
                           path=origin["path"], origin=origin["sourceSha256"], originSize=origin["bytes"],
                           originBlob=origin["gitBlobSha1"], inside=i%2, recordedExit=rows[0]["exit"], forecasts=forecasts))
    need(len({r["sha"] for r in result}) == 24 and len({r["origin"] for r in result}) == 12
         and all(r["origin"] == result[i ^ 1]["origin"] for i, r in enumerate(result)), "Training groups overlap")
    return dict(report=PARSED, manifest=manifest_pin, bindings=exe["lower"], rows=result)


def check_bytes(raw, sha, size, blob):
    need(digest(raw) == sha and len(raw) == size
         and hashlib.sha1(b"blob "+str(size).encode()+bytes([0])+raw).hexdigest() == blob, "Wrong source or wrapper")


def testcase(row, cache, fetch):
    path = row["path"]
    need(re.fullmatch(r"test/language/module-code/[a-zA-Z0-9_.-]+\.js", path), "Unexpected Test262 source")
    local = cache / row["origin"]
    if local.exists():
        raw = local.read_bytes()
    else:
        need(fetch, "Missing public training source " + path)
        with urlopen(f"https://raw.githubusercontent.com/tc39/test262/{TEST262}/{path}", timeout=20) as res:
            raw = res.read(8193)
        check_bytes(raw, row["origin"], row["originSize"], row["originBlob"])
        local.write_bytes(raw)
    check_bytes(raw, row["origin"], row["originSize"], row["originBlob"])
    if row["inside"]:
        fence = bytes([96])
        escaped = raw.replace(b"\\", b"\\\\").replace(fence, b"\\" + fence).replace(b"${", b"\\${")
        raw = fence + b"\n" + escaped + b"\n" + fence + b";\n"
    check_bytes(raw, row["sha"], row["size"], row["blob"])
    return raw


def inputs(training, cache, fetch):
    natural = pinned(DIR / (NATURAL + ".jsonld"), NATURAL)
    node = shutil.which("node")
    need(node and subprocess.check_output([node, "--version"], text=True).strip() == "v24.20.0", "Expected Node v24.20.0")
    need(digest((Path(__file__).parent / "syntax-adaptation-protocol.md").read_bytes()) == PROTOCOL, "Protocol drift")
    cache.mkdir(parents=True, exist_ok=True)
    warm, adapt, audit, truth = [], [], [], {}
    for i, row in enumerate(training["rows"]):
        raw = testcase(row, cache, fetch)
        labels = {goal: evaluate(node, raw, goal) for goal in ("commonjs", "module")}
        need(labels["commonjs"] == (row["recordedExit"] == 0), "Old Test262 oracle differs")
        item = dict(sha=row["sha"], inside=row["inside"], recording=PARSED, forecasts=row["forecasts"])
        truth[row["sha"]] = labels
        (warm if i < 8 else adapt).append(item)
    prior = {r["source"]["@id"]: r for r in natural["checks"]}
    for row in natural["cohort"]["audit"]:
        raw = source_bytes(row, cache, fetch)
        labels = {goal:evaluate(node, raw, goal) for goal in ("commonjs", "module")}
        need(all(labels[g] == prior[row["@id"]][g] for g in labels), "Evaluation oracle drift")
        forecasts = {}
        for arm in ("fixed", "fixedContextual"):
            f = row["forecasts"][arm]
            forecasts[f["branch"]] = dict(trace=f["lowerTrace"], prediction="1" if f["predictsPass"] else "0", upperTrace=f["upperTrace"])
        audit.append(dict(sha=row["sourceSha256"], inside=row["insideTemplate"], recording=NATURAL, forecasts=forecasts))
        truth[row["sourceSha256"]] = labels
    need(len(truth) == 39 and [len(p) for p in (warm, adapt, audit)] == [8, 16, 15], "Partition overlap")
    return (warm, adapt, audit, truth,
            {PARSED:training["bindings"], NATURAL:natural["cohort"]["lowerPolicies"]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    sys.stdout.buffer.write(dumps(extract(parser.parse_args().archive)))
