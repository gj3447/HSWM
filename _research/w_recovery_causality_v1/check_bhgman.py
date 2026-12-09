"""Run the installed HSWM command against isolated Son program revisions and one fixed W archive."""
import argparse
import copy
import hashlib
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

        # Rebind the same source to a different tracked path. The old path is absent in this fixture.
        relocated = copy.deepcopy(bundle)
        prog = next(n for n in relocated["nodes"] if n["properties"].get("program_id") == "native-choice")
        link = next(e for e in relocated["relations"] if e["from_uid"] == prog["uid"] and e["type"] == "USES_KNOWLEDGE")
        knowledge = next(n for n in relocated["nodes"] if n["uid"] == link["to_uid"])["properties"]
        old_path = knowledge["source_path"]
        new_path = "evidence/relocated/native-choice.json"
        readback = original["referenceRead"]
        assert readback == {"relation": "USES_KNOWLEDGE", "uid": link["to_uid"], "path": old_path,
                            "sha256": knowledge["source_sha256"], "byteLength": (work / old_path).stat().st_size}
        prog["properties"]["basis"] = knowledge["source_path"] = new_path
        next(b for b in relocated["artifact_bindings"] if b["path"] == old_path)["path"] = new_path
        (work / new_path).parent.mkdir(parents=True)
        (work / old_path).rename(work / new_path)
        subprocess.run(["git", "-C", work, "add", "--", new_path], check=True)
        write(relocated)
        moved = run(0)
        assert moved["referenceRead"] == {**readback, "path": new_path}
        assert moved["programSha256"] != original["programSha256"]
        assert moved["observation"] == original["observation"] and moved["checks"] == original["checks"]
        assert moved["execution"]["outputSha256"] == original["execution"]["outputSha256"]
        (work / new_path).rename(work / old_path)

        strict = copy.deepcopy(bundle)
        criterion = next(n["properties"] for n in strict["nodes"] if n["properties"].get("metric") == "changed")
        criterion["threshold"] = 5
        write(strict)
        changed = run(1)
        assert changed["verdict"] == "HOLD" and changed["observation"] == original["observation"]
        assert changed["execution"]["outputSha256"] == original["execution"]["outputSha256"]
        assert changed["programSha256"] != original["programSha256"]
        # All three REQUIRES edges still exist; missing scope must never silently remove one.
        del criterion["scope"]
        write(strict)
        assert "invalid graph or role ownership" in run(2)

        write(bundle)
        restored = run(0)
        assert restored == original

        for relation in ("JUDGED_BY", "OWNED_BY"):
            bad = copy.deepcopy(bundle)
            edge = next(e for e in bad["relations"] if e["type"] == relation)
            edge["to_uid"] = "sym:Concept:hswm-bhgman-spirit"
            write(bad)
            assert "invalid graph or role ownership" in run(2)

        # Two registered UIDs with one public program name cannot supply complementary rules.
        collision = copy.deepcopy(bundle)
        source = next(n for n in collision["nodes"] if n["properties"].get("program_id") == "native-choice")
        variant = {**source, "uid": source["uid"] + "-second"}
        collision["nodes"].append(variant)
        extra = [{**e, "from_uid": variant["uid"]} for e in collision["relations"] if e["from_uid"] == source["uid"]]
        root_edge = next(e for e in collision["relations"] if e["type"] == "HAS_PROGRAM" and e["to_uid"] == source["uid"])
        collision["relations"].extend([*extra, {**root_edge, "to_uid": variant["uid"]}])
        collision["expected_counts"].update(nodes=len(collision["nodes"]), relations=len(collision["relations"]))
        write(collision)
        assert "invalid graph or role ownership" in run(2)

        # A valid graph can reference a different runtime. The monitor must return RECHECK after execution.
        other = copy.deepcopy(bundle)
        ref = next(n["properties"] for n in other["nodes"] if n["properties"].get("program_id") == "native-choice")
        path = work / ref["basis"]
        saved = path.read_bytes()
        result = json.loads(saved)
        result["kernel_sha256"]["semantic-context-domain.js"] = hashlib.sha256(b"different test revision").hexdigest()
        path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        pin = hashlib.sha256(path.read_bytes()).hexdigest()
        ref["reference_sha256"] = pin
        for n in other["nodes"]:
            if n["properties"].get("source_path") == ref["basis"]:
                n["properties"]["source_sha256"] = pin
        next(b for b in other["artifact_bindings"] if b["path"] == ref["basis"])["sha256"] = pin
        write(other)
        mismatch = run(1)
        assert mismatch["verdict"] == "RECHECK" and mismatch["observation"] is None
        assert mismatch["execution"]["exitCode"] == 0 and mismatch["reason"] == "native kernel revision differs from reference"
        path.write_bytes(saved)

        write(bundle)
        missing = run(1, work / "missing-archive")
        assert missing["verdict"] == "RECHECK" and missing["observation"] is None
        assert missing["execution"]["exitCode"] != 0
        return {"original": original, "threshold_five": changed, "restored_program": restored["programSha256"],
                "missing_observation": missing["verdict"], "kernel_mismatch": mismatch["verdict"],
                "relocated_source": moved["referenceRead"],
                "refused_programs": ["missing criterion scope", "ambiguous program name"], "refused_edges": ["JUDGED_BY", "OWNED_BY"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hswm", type=Path, required=True)
    print(json.dumps(check(parser.parse_args().hswm.resolve()), ensure_ascii=False, indent=2))
