"""Measure syntax goals on pinned public bytes and replay upper W feedback on fixed lower forecasts."""
import argparse
from fractions import Fraction
import hashlib
import itertools
import json
from pathlib import Path
import re
import shutil
import sys
import subprocess
import tempfile
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
SOURCE = "904d771288092fc14ee5bf3681d0609f95b80a4a95456bacf046a35238251660"
ORIGIN = "688712703fce15a7030d4caffb7d663617d4d2ac"
NODE_REV = "71b8b174857e25106d39b61a9e6f30d927da8b01"
PROTOCOL = "ebc45969323e59cdc65105fef890def7d8b4d031780836ea6419e60c432f5343"
NS = "urn:hswm:upper-syntax-goal:v1:"
BRANCHES = ("bias", "contextual")
ARMS = ("learned", "fixed", "fixedContextual", "rule")
GOALS = ("commonjs", "module")


def need(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def dumps(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def historical(path):
    raw = path.read_bytes()
    need(digest(raw) == SOURCE, "Wrong historical report")
    report = json.loads(raw)
    exe, manifest = report["execution"], report["manifest"]
    trained, checked = exe["trained"], exe["checked"]
    manifest_pin = digest((json.dumps(manifest, separators=(",", ":"), ensure_ascii=False) + "\n").encode())
    need(report["originRevision"] == ORIGIN and manifest_pin == report["manifestSha256"] == exe["manifestSha256"],
         "Wrong implementation or population")
    need(checked["key"] == trained["trained"] and checked["key"]["revisionId"] == 8
         and trained["journalHeadSha256"] == checked["journalHeadSha256"] and trained["pid"] != checked["pid"],
         "Upper policy reopening differs")
    need(checked["featureNames"] == ["bias", "exportInCjs", "exportInsideTemplate"]
         and exe["modelCalls"] == trained["modelCalls"] == checked["modelCalls"] == 0, "Upper scope differs")
    train, audit = [], []
    cases = manifest["cases"]
    need(len(exe["parsedScopes"]) == len(cases) == len({c["sourceSha256"] for c in cases}) == 23,
         "Population or source overlap")
    need(len(trained["observed"]) == 8 and all(len(checked[a]) == 15 for a in ARMS), "Incomplete historic runs")

    def forecast(row, case, index, upper):
        sha, branch = case["sourceSha256"], row["lower"]["branch"]
        lower = row["lower"]
        binding = exe["lower"][branch]
        need(row["id"] == f"sealed-{index}.cjs" and sha == row["sourceSha256"] == lower["sourceSha256"]
             and row["policyKey"] == upper and lower["journalHeadSha256"] == binding["head"]
             and lower["policyKey"] == binding["policyKey"] and lower["evidenceSha256"] == binding["evidenceSha256"]
             and lower["owner"] == binding["owner"], "Unbound policy or prediction")
        need(row["prediction"] == lower["prediction"] and row["prediction"] in ("0", "1")
             and row["exit"] in (0, 1) and row["correct"] == ((row["exit"] == 0) == (row["prediction"] == "1")),
             "Historical outcome differs")
        return dict(branch=branch, predictsPass=row["prediction"] == "1", upperTrace=row["upperTraceSha256"],
                    lowerTrace=lower["traceSha256"])

    for i, case in enumerate(cases):
        scope = exe["parsedScopes"][i]
        need(case["goal"] == "CJS" and case["group"] == "cjs-export" and scope in (0, 1)
             and (case["variant"] == "template") == bool(scope), "Feature or goal differs")
        key = case["sourceSha256"]
        base = {"@id": NS + "source-" + key, "sourceSha256": key, "insideTemplate": scope}
        if i < 8:
            row = trained["observed"][i]
            need(case["partition"] == "TRAIN", "Training partition")
            route = forecast(row, case, i, {**checked["key"], "revisionId": i})
            train.append({**base, "@type": "TrainingFeedback", "ordinal": i + 1, "priorRevision": i,
                          "originSha256": case["origin"]["sourceSha256"], **route, "reward": int(row["correct"]),
                          "observedExit": row["exit"], "outcomeSha256": row["outcomeSha256"],
                          "feedbackSha256": row["feedbackSha256"]})
        else:
            need(case["partition"] == "AUDIT" and case["repository"] == "nodejs/node"
                 and case["revision"] == NODE_REV, "Audit partition")
            rows = {arm: checked[arm][i-8] for arm in ARMS}
            need(len({r["exit"] for r in rows.values()}) == 1, "Historical oracle differs across arms")
            forecasts = {arm: forecast(row, case, i, checked["key"] if arm == "learned" else None)
                         for arm, row in rows.items()}
            for arm, branch in zip(("fixed", "fixedContextual"), BRANCHES):
                need(forecasts[arm]["branch"] == branch, "Fixed lower policy changed")
            for arm in ("learned", "rule"):
                fixed = "fixed" if forecasts[arm]["branch"] == "bias" else "fixedContextual"
                need(forecasts[arm]["predictsPass"] == forecasts[fixed]["predictsPass"], "Lower response differs")
            audit.append({**base, "@type": "AuditSource", "path": case["path"], "gitBlobSha1": case["gitBlobSha1"],
                          "bytes": case["bytes"], "observedExit": rows["learned"]["exit"], "forecasts": forecasts})
    need(len({row["originSha256"] for row in train}) == 4, "Training pairs differ")
    return {"manifestSha256": manifest_pin, "upperKey": checked["key"], "journalHead": checked["journalHeadSha256"],
            "partitionLock": trained["lock"]["sha256"], "lowerPolicies": exe["lower"], "training": train, "audit": audit}


def source_bytes(row, cache, fetch):
    path, pin = row["path"], row["sourceSha256"]
    need(re.fullmatch(r"test/(?:[\w.-]+/)*[\w.-]+", path) and ".." not in path.split("/")
         and re.fullmatch(r"[0-9a-f]{64}", pin) and 0 < row["bytes"] <= 8192, "Invalid source")
    local = cache / pin
    if local.exists():
        raw = local.read_bytes()
    else:
        need(fetch, "Missing pinned public source in cache: " + pin)
        with urlopen(f"https://raw.githubusercontent.com/nodejs/node/{NODE_REV}/{path}", timeout=20) as response:
            raw = response.read(8193)
    blob = hashlib.sha1(b"blob " + str(len(raw)).encode() + bytes([0]) + raw).hexdigest()
    need(len(raw) == row["bytes"] and digest(raw) == pin and blob == row["gitBlobSha1"], "Public bytes differ")
    if not local.exists():
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            tmp.write(raw)
        Path(tmp.name).replace(local)
    return raw


def evaluate(node, raw, goal):
    result = subprocess.run([node, "--check", "--input-type=" + goal, "-"], input=raw, capture_output=True,
                            env={"LC_ALL": "C"}, timeout=5)
    need(result.returncode == 0 or (result.returncode == 1 and b"SyntaxError:" in result.stderr),
         "Checker did not return a syntax observation")
    return result.returncode == 0


def predict(training, rewards, inside):
    # With x=(1,1,t) the sufficient statistics are counts by the two possible contexts.
    # Ridge coefficients for the identical first two columns are equal.
    # (1+2n)*u + k*v = sum(y), 2k*u + (1+k)*v = sum(t*y).
    scores = []
    for branch in BRANCHES:
        rows = [(row["insideTemplate"], reward) for row, reward in zip(training, rewards, strict=True)
                if row["branch"] == branch]
        n, k = len(rows), sum(t for t, _ in rows)
        y, ty = sum(r for _, r in rows), sum(t*r for t, r in rows)
        determinant = (1 + 2*n)*(1 + k) - 2*k*k
        u = Fraction(y*(1+k) - k*ty, determinant)
        v = Fraction((1+2*n)*ty - 2*k*y, determinant)
        scores.append(2*u + inside*v)
    return BRANCHES[int(scores[1] > scores[0])]


def placements(training):
    indices = [[i for i, row in enumerate(training) if row["branch"] == branch] for branch in BRANCHES]
    groups = [itertools.combinations(group, sum(training[i]["reward"] for i in group)) for group in indices]
    for left, right in itertools.product(*groups):
        enabled = set(left + right)
        yield [int(i in enabled) for i in range(len(training))]


def measure(cohort, cache, fetch):
    node = shutil.which("node")
    need(node and subprocess.check_output([node, "--version"], text=True).strip() == "v24.20.0", "Node version differs")
    need(digest((HERE / "syntax-goal-protocol.md").read_bytes()) == PROTOCOL, "Protocol differs")
    need(digest(dumps(cohort)) == "1594b7849bb6297c3a57864cf0f0e5d1898e663673ec63e398d7418a2fcf5931",
         "Portable projection differs from the verified archive")
    cache.mkdir(parents=True, exist_ok=True)
    train, audit = cohort["training"], cohort["audit"]
    observations = []
    for row in audit:
        raw = source_bytes(row, cache, fetch)
        observed = {g: evaluate(node, raw, g) for g in GOALS}
        need(observed["commonjs"] == (row["observedExit"] == 0), "Original oracle did not reproduce")
        observations.append({"@id": NS + "check-" + row["sourceSha256"], "@type": "SyntaxCheck",
                             "source": {"@id": row["@id"]}, **observed})
    reward = [r["reward"] for r in train]
    routes, paired = [], []
    for row in audit:
        for arm in ARMS:
            forecast = row["forecasts"][arm]
            paired.append({"@id": NS + arm + "-" + row["sourceSha256"], "@type": "PairedForecast",
                           "source": {"@id": row["@id"]}, "arm": arm, "branch": forecast["branch"],
                           "predictsPass": forecast["predictsPass"], "upperTrace": forecast["upperTrace"],
                           "lowerTrace": forecast["lowerTrace"]})
        routed = predict(train, reward, row["insideTemplate"])
        need(routed == row["forecasts"]["learned"]["branch"], "Observed-reward route did not reproduce")
        routes.append(row["forecasts"])

    def replay(name, training, rewards):
        choices = {t: predict(training, rewards, t) for t in (0, 1)}
        right = 0
        for row, arms, observed in zip(audit, routes, observations, strict=True):
            arm = "fixed" if choices[row["insideTemplate"]] == "bias" else "fixedContextual"
            right += arms[arm]["predictsPass"] == observed["commonjs"]
        return {"@id": NS + name, "@type": "FeedbackReplay", "arm": name, "rewardBits": "".join(map(str, rewards)),
                "routeActive": choices[0], "routeTemplate": choices[1], "correct": right, "cases": len(audit)}

    replays = [replay("initial", [], []), replay("zero", train, [0]*len(train)), replay("observed", train, reward)]
    for values in placements(train):
        replays.append(replay("within-branch-" + "".join(map(str, values)), train, values))
    return {"@context": {"@vocab": NS, "prov": "http://www.w3.org/ns/prov#"}, "@id": NS + "experiment",
            "@type": "prov:Activity", "prov:used": [{"@id": "urn:sha256:" + SOURCE}, {"@id": "urn:sha256:" + PROTOCOL}],
            "comparison": {"@id": NS + "criterion", "@type": "ComparisonProgram",
                           "declaredJudge": {"@id": "bhgman:trinity:son"}, "querySha256": digest((HERE / "syntax-goal.rq").read_bytes())},
            "observation": {"@id": NS + "monitor", "@type": "ObservationProgram",
                            "declaredObserver": {"@id": "bhgman:trinity:spirit"}, "scriptSha256": digest(Path(__file__).read_bytes())},
            "implementationCommit": ORIGIN, "publicSourceCommit": NODE_REV, "nodeVersion": "v24.20.0",
            "newModelCalls": 0, "sharedWrites": 0, "checkerCalls": len(observations)*2,
            "cohort": cohort, "checks": observations, "pairedForecasts": paired, "feedbackReplays": replays}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path, help="owner report with the pinned SHA-256")
    source.add_argument("--receipt", type=Path, help="public content-addressed JSON-LD receipt to reproduce")
    parser.add_argument("--cache", type=Path, required=True, help="directory for verified public source bytes")
    parser.add_argument("--fetch", action="store_true", help="retrieve missing bytes from the pinned public Node revision")
    args = parser.parse_args()
    if args.archive:
        cohort = historical(args.archive)
    else:
        published = args.receipt.read_bytes()
        need(digest(published) == args.receipt.stem, "Published receipt digest differs")
        cohort = json.loads(published)["cohort"]
    result = dumps(measure(cohort, args.cache, args.fetch))
    if args.receipt:
        need(result == published, "Published and reproduced bytes differ")
        print("재현 통과", digest(result))
    else:
        sys.stdout.buffer.write(result)


if __name__ == "__main__":
    main()
