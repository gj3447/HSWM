"""Run the installed HSWM command against isolated Son program revisions and one fixed W archive."""
import argparse
import copy
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = Path("ontology/workspace/HSWM_WORKSPACE.v1.json")


def check(runtime):
    cli = ROOT / "src/hswm/effect-runtime/bin/hswm-bhgman"
    entry = next(e for e in json.loads((ROOT / MANIFEST).read_bytes())["entries"] if e["id"] == "bhgman")
    bundle = json.loads((ROOT / entry["bundle"]).read_bytes())
    paths = {str(MANIFEST), entry["bundle"], entry["document"], *entry["shapes"],
             *(q["path"] for q in entry["queries"]), *(a["path"] for a in bundle["artifact_bindings"])}
    with tempfile.TemporaryDirectory() as dirname:
        work = Path(dirname)
        for filename in paths:
            (work / filename).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / filename, work / filename)
        subprocess.run(["git", "init", "-q", work], check=True)
        subprocess.run(["git", "-C", work, "add", "--", *sorted(paths)], check=True)

        def run(expected_code, origin=runtime):
            r = subprocess.run([cli, "run", "native-choice", "--checkout", work, "--hswm", origin],
                               capture_output=True, text=True, timeout=50)
            if r.returncode != expected_code:
                raise ValueError(f"unexpected CLI exit {r.returncode}: {r.stdout[-800:]} {r.stderr}")
            return json.loads(r.stdout) if r.stdout else r.stderr

        original = run(0)
        assert original["verdict"] == "PROCEED"
        assert original["observation"] == {"cases": 6, "changed": 4, "restored": 6}

        def write(data):
            (work / entry["bundle"]).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")

        strict = copy.deepcopy(bundle)
        criterion = next(n["properties"] for n in strict["nodes"] if n["properties"].get("metric") == "changed")
        criterion["threshold"] = 5
        write(strict)
        changed = run(1)
        assert changed["verdict"] == "HOLD" and changed["observation"] == original["observation"]
        assert changed["execution"]["outputSha256"] == original["execution"]["outputSha256"]
        assert changed["programSha256"] != original["programSha256"]
        write(bundle)
        restored = run(0)
        assert restored == original

        for relation in ("JUDGED_BY", "OWNED_BY"):
            bad = copy.deepcopy(bundle)
            edge = next(e for e in bad["relations"] if e["type"] == relation)
            edge["to_uid"] = "sym:Concept:hswm-bhgman-spirit"
            write(bad)
            assert "invalid graph or role ownership" in run(2)

        write(bundle)
        missing = run(1, work / "missing-archive")
        assert missing["verdict"] == "RECHECK" and missing["observation"] is None
        assert missing["execution"]["exitCode"] != 0
        return {"original": original, "threshold_five": changed, "restored_program": restored["programSha256"],
                "missing_observation": missing["verdict"], "refused_edges": ["JUDGED_BY", "OWNED_BY"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hswm", type=Path, required=True)
    print(json.dumps(check(parser.parse_args().hswm.resolve()), ensure_ascii=False, indent=2))
