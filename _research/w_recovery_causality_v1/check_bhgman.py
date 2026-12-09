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

        def run(expected_code, origin=runtime, name="native-choice"):
            r = subprocess.run([cli, "run", name, "--checkout", work, "--hswm", origin],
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
        # The second Son program reads measured W revisions through a separate, read-only Spirit tool.
        recovery_name = "syntax-recovery"
        def recover(code=1):
            return run(code, name=recovery_name)
        write(bundle)
        hold = recover()
        assert hold["verdict"] == "HOLD" and hold["observation"] == {
            "cases":15,"gained":0,"lost":0,"treatmentCorrect":7,"controlCorrect":7}
        assert hold["followUp"]["status"] == "OBSERVED"
        assert (hold["followUp"]["bestFit"],hold["followUp"]["auditRangeAtBestFit"],hold["followUp"]["bestJoint"]) == (13,[7,7],26)

        wrong_owner = copy.deepcopy(bundle)
        step = next(n["uid"] for n in wrong_owner["nodes"] if n["properties"].get("step_id")=="inspect-feature-collisions")
        next(e for e in wrong_owner["relations"] if e["from_uid"]==step and e["type"]=="OWNED_BY")["to_uid"]="sym:Concept:hswm-bhgman-spirit"
        write(wrong_owner)
        assert "invalid graph or role ownership" in recover(2)

        relaxed = copy.deepcopy(bundle)
        next(n for n in relaxed["nodes"] if n["properties"].get("metric") == "gained")["properties"]["threshold"] = 0
        write(relaxed)
        proceed = recover(0)
        assert proceed["verdict"] == "PROCEED" and "followUp" not in proceed
        assert proceed["observation"] == hold["observation"] and proceed["execution"] == hold["execution"]
        assert proceed["programSha256"] != hold["programSha256"]

        data_node = next(n for n in bundle["nodes"] if n["properties"].get("standard_graph_role") == "BHG_OBSERVATION_SOURCE")
        src_path = data_node["properties"]["source_path"]
        src = work/src_path
        raw = src.read_bytes()
        for role, field, phase in [("ADAPT_READ","request_sha256","primary"),("ADAPT_TRAIN_INPUT","inside_template","follow")]:
            changed_data = json.loads(raw)
            target = next(n["properties"] for n in changed_data["nodes"] if n["properties"].get("standard_graph_role")==role
                          and (phase=="primary" or n["properties"].get("adaptation_partition")=="adapt"))
            target[field] = "0"*64 if phase=="primary" else 1-target[field]
            src.write_text(json.dumps(changed_data,ensure_ascii=False,indent=2)+"\n")
            mutated = copy.deepcopy(bundle)
            new_hash = hashlib.sha256(src.read_bytes()).hexdigest()
            next(n for n in mutated["nodes"] if n["uid"]==data_node["uid"])["properties"]["source_sha256"]=new_hash
            next(b for b in mutated["artifact_bindings"] if b["path"]==src_path)["sha256"]=new_hash
            write(mutated)
            decision = recover()
            if phase=="primary":
                assert decision["verdict"]=="RECHECK" and decision["observation"] is None and "followUp" not in decision
            else:
                assert decision["verdict"]=="HOLD" and decision["observation"]==hold["observation"]
                assert decision["followUp"]["status"]=="RECHECK" and "table" not in decision["followUp"]
        src.write_bytes(raw)
        write(bundle)
        assert recover()==hold
        return {"recovery":hold, "relaxed_recovery":proceed["verdict"], "original": original, "threshold_five": changed, "restored_program": restored["programSha256"],
                "missing_observation": missing["verdict"], "kernel_mismatch": mismatch["verdict"],
                "relocated_source": moved["referenceRead"],
                "refused_programs": ["missing criterion scope", "ambiguous program name"], "refused_edges": ["JUDGED_BY", "OWNED_BY"]}


def recovery_receipt():
    """Publish the measured verdict and conditional follow-up from the normal native entry point."""
    cli = ROOT / "src/hswm/effect-runtime/bin/hswm-bhgman"
    run = subprocess.run([cli,"run","syntax-recovery","--checkout",ROOT],capture_output=True,timeout=50)
    if run.returncode != 1 or not run.stdout:
        raise ValueError(f"expected a completed HOLD judgment: {run.stderr.decode()}")
    report = json.loads(run.stdout)
    follow = report["followUp"]
    if report["verdict"] != "HOLD" or follow["status"] != "OBSERVED":
        raise ValueError("expected a completed feature observation")
    ns = "urn:hswm:bhgman-syntax-recovery:"
    output = hashlib.sha256(run.stdout).hexdigest()
    manifest = json.loads((ROOT/MANIFEST).read_bytes())
    program = next(entry for entry in manifest["entries"] if entry["id"]=="bhgman")
    raw = (ROOT/program["bundle"]).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == report["programSha256"]
    props = next(n["properties"] for n in json.loads(raw)["nodes"] if n["uid"] == report["programUid"])
    pins = [report["programSha256"],report["referenceSha256"],report["archiveSha256"],props["protocol_sha256"],
            report["execution"]["querySha256"],report["execution"]["dataSha256"],follow["trainingSha256"],follow["querySha256"]]
    low, high = follow["auditRangeAtBestFit"]
    return {"@context":{"@vocab":ns,"prov":"http://www.w3.org/ns/prov#"},
            "@id":ns+output,"@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+pin} for pin in pins],
            "executionRole":{"@id":report["executor"]},"criteriaOwner":{"@id":report["judge"]},
            "observationRole":{"@id":report["observer"]},"program":{"@id":"urn:hswm:kg:node:"+report["programUid"]},
            "cliOutputSha256":output,"programSha256":report["programSha256"],"verdict":report["verdict"],
            "goal":report["goal"],"control":report["control"],"treatment":report["treatment"],
            "observation":report["observation"],"checks":report["checks"],"pairedQueryOutput":report["execution"]["outputSha256"],
            "followUp":{"@id":ns+output+"-follow","trigger":"HOLD","status":follow["status"],"programStep":follow["id"],
                        "queryOutputSha256":follow["outputSha256"],"fitCases":follow["fitCases"],"auditCases":follow["auditCases"],
                        "table":[{"@id":ns+output+"-"+r["active"]+"-"+r["template"],**r} for r in follow["table"]],
                        "bestFit":follow["bestFit"],"minAuditAtBestFit":low,"maxAuditAtBestFit":high,
                        "bestAudit":follow["bestAudit"],"bestJoint":follow["bestJoint"]},
            "scope":"FIXED_DELEGATES_TWO_OBSERVED_FEATURE_VECTORS","newModelCalls":0,"sharedWrites":0}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--hswm", type=Path, help="trusted checkout containing the private fixed-action archive")
    mode.add_argument("--recovery-receipt", action="store_true", help="reproduce the public recovery judgment")
    args = parser.parse_args()
    print(json.dumps(recovery_receipt() if args.recovery_receipt else check(args.hswm.resolve()), ensure_ascii=False, indent=2))
