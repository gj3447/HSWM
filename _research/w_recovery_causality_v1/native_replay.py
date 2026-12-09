"""Feed a fixed archived action sequence into the HSWM native policy functions."""
import argparse
import hashlib
import json
import subprocess
import tarfile
from pathlib import Path

ARCHIVE = "4d3ec4211aceaa5b578ea343ad5aecc3c6b4e64763a2c2c81780a0378bd55f29"
INITIAL = "7dcf73066f709cd2e1cbc3422a2af4819c191bc9a4a7fcca6709cc885112bd57"
LEARNED = "41baa4cdd809364794a4987846c9c4df92a6aa65febec5b369d0a965abb0e862"


def extract(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != ARCHIVE:
        raise ValueError("unexpected archive revision")
    with tarfile.open(path) as archive:
        def raw(member):
            return archive.extractfile("cohort/run/" + member).read()

        def obj(folder, sha):
            data = raw(folder + "/objects/" + sha)
            if hashlib.sha256(data).hexdigest() != sha:
                raise ValueError("invalid content binding")
            return json.loads(data)

        states = []
        for item in archive.getmembers():
            if item.name.startswith("cohort/run/initial/journal-objects/"):
                journal = json.load(archive.extractfile(item))
                for binding in journal.get("writeBindings", []):
                    states.append(obj("initial", binding["envelope"]["sha256"]))
        revisions = sorted({json.load(archive.extractfile(m))["stateRevision"] for m in archive.getmembers()
                            if m.name.startswith("cohort/run/native/journal-objects/")})
        rows = json.loads(raw("summary.json"))["rows"]
        training, evaluation = [], []
        for row in rows:
            phase, task = row["phase"], row["task"]
            if phase not in ("train", "learned"):
                continue
            trace = obj("native", row["traceSha256"])
            req = obj("native", trace["requestContent"]["sha256"])["assembly"]
            selection = req["selection"]
            if selection["candidateId"] != row["candidate"] or trace["executionId"] != row["executionId"]:
                raise ValueError("action/trace mismatch")
            if phase == "train":
                step = json.loads(raw("learn-%d.json" % (row["policyRevision"] + 1)))
                reward = step["feedback"]["reward"]
                if (reward != int(row["correct"]) or step["feedback"]["traceContent"]["sha256"] != row["traceSha256"]
                        or step["policy"]["feedbackSha256"] != step["outcomeContent"]["sha256"]):
                    raise ValueError("outcome/feedback mismatch")
                training.append(dict(action=row["candidate"], features=selection["features"], reward=reward,
                                     outcome=step["outcomeContent"]["sha256"], expected=step["policy"]))
            else:
                evaluation.append(dict(id=task["id"], event=req["payload"]["event"], features=selection["features"],
                                       expected=row["candidate"], trace=row["traceSha256"], plan=req["planSha256"]))
        if len(training) != 18 or len(evaluation) != 6:
            raise ValueError("incomplete cohort")
        return dict(atoms=states, revisions=revisions, initial=obj("initial", INITIAL), learned=obj("learned-snapshot", LEARNED),
                    train=training, evaluate=evaluation)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hswm", type=Path, required=True, help="checkout with compiled runtime and owner-local archive")
    parser.add_argument("--observe", action="store_true", help="emit choices for an external judgment program")
    args = parser.parse_args()
    home = args.hswm.resolve()
    archive = home / ".hswm-local/tool-harness-learning-2026-10-20/artifacts/cohort-02.tar.gz"
    argv = ["node", Path(__file__).with_name("native_reward.mjs"), home]
    if args.observe:
        argv.append("--observe")
    subprocess.run(argv, check=True,
                          text=True, input=json.dumps(extract(archive)), capture_output=False)
