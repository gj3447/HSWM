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


def program_checkout(work):
    manifest = json.loads((ROOT / MANIFEST).read_bytes())
    entry = next(e for e in manifest["entries"] if e["id"] == "bhgman")
    bundle = json.loads((ROOT / entry["bundle"]).read_bytes())
    paths = {str(MANIFEST), entry["bundle"], entry["document"], *entry["shapes"],
             *(q["path"] for q in entry["queries"]), *(a["path"] for a in bundle["artifact_bindings"])}
    for filename in paths:
        (work / filename).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / filename, work / filename)
    subprocess.run(["git", "init", "-q", work], check=True)
    subprocess.run(["git", "-C", work, "add", "--", *sorted(paths)], check=True)
    return manifest, entry, bundle


def check(runtime):
    cli = ROOT / "src/hswm/effect-runtime/bin/hswm-bhgman"
    with tempfile.TemporaryDirectory() as dirname:
        work = Path(dirname)
        manifest, entry, bundle = program_checkout(work)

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

        reference = hold["referenceRead"]
        hop = reference["via"]
        route = next(r for r in entry["anchor_routes"] if r["uid"] == hop["uid"])
        assert (hop["entry"], hop["sourceId"], hop["relation"]) == ("w-syntax", "syntax-adaptation", "READS_SOURCE_NODE")
        assert route["sha256"] == hold["execution"]["dataSha256"] == hop["bundleSha256"]
        assert hashlib.sha256((work / reference["path"]).read_bytes()).hexdigest() == reference["sha256"]
        assert (work / reference["path"]).stat().st_size == reference["byteLength"]

        unlinked = copy.deepcopy(bundle)
        unlinked["relations"] = [e for e in unlinked["relations"] if e["type"] != hop["relation"]]
        unlinked["expected_counts"]["relations"] = len(unlinked["relations"])
        write(unlinked)
        assert "invalid graph or role ownership" in recover(2)
        mislabeled = copy.deepcopy(bundle)
        next(a for a in mislabeled["anchors"] if a["uid"] == hop["uid"])["required_labels"] = ["UnavailableRole"]
        write(mislabeled)
        label_check = recover()
        assert label_check["verdict"] == "RECHECK" and label_check["referenceRead"] is None
        assert "required labels" in label_check["reason"]
        write(bundle)

        def write_route(revision=None, source_revision=None):
            updated = copy.deepcopy(manifest)
            entries = {e["id"]: e for e in updated["entries"]}
            edge = next(r for r in entries["bhgman"]["anchor_routes"] if r["uid"] == hop["uid"])
            selected = next(s for s in entries[edge["entry"]]["additional_sources"] if s["id"] == edge["source"])
            if revision is not None:
                edge["sha256"] = revision
            if source_revision is not None:
                selected["sha256"] = source_revision
            (work / MANIFEST).write_text(json.dumps(updated, ensure_ascii=False) + "\n")

        # All program-local source paths are intact. A stale route alone invalidates the read.
        write_route(revision="0" * 64)
        stale_route = recover()
        assert stale_route["verdict"] == "RECHECK" and stale_route["referenceRead"] is None
        assert stale_route["observation"] is None and "execution" not in stale_route
        assert "manifest source pin" in stale_route["reason"]
        write_route()
        assert recover() == hold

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
            write_route(new_hash, new_hash)
            decision = recover()
            if phase=="primary":
                assert decision["verdict"]=="RECHECK" and decision["observation"] is None and "followUp" not in decision
            else:
                assert decision["verdict"]=="HOLD" and decision["observation"]==hold["observation"]
                assert decision["followUp"]["status"]=="RECHECK" and "table" not in decision["followUp"]
        src.write_bytes(raw)
        write_route()
        write(bundle)
        assert recover()==hold
        return {"recovery":hold, "stale_route":stale_route, "relaxed_recovery":proceed["verdict"], "original": original, "threshold_five": changed, "restored_program": restored["programSha256"],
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
    reference = report["referenceRead"]
    via = reference["via"]
    assert reference["sha256"] == report["referenceSha256"] and via["bundleSha256"] == report["execution"]["dataSha256"]
    # Change only the public route digest. The program and observation bundle keep their exact bytes.
    with tempfile.TemporaryDirectory() as dirname:
        work = Path(dirname)
        candidate, entry, _ = program_checkout(work)
        manifest_path = work / MANIFEST
        original_manifest = manifest_path.read_bytes()
        route = next(r for r in entry["anchor_routes"] if r["uid"] == via["uid"])
        old_pin = route["sha256"]
        stale_pin = "0" * 64
        # The same projection also appears under additional_sources. Change only the selected route.
        route["sha256"] = stale_pin
        edited_manifest = (json.dumps(candidate, ensure_ascii=False, indent=2) + "\n").encode()
        assert edited_manifest.count(stale_pin.encode()) == original_manifest.count(stale_pin.encode()) + 1
        assert edited_manifest.replace(stale_pin.encode(), old_pin.encode(), 1) == original_manifest
        manifest_path.write_bytes(edited_manifest)
        def replay():
            return subprocess.run([cli, "run", "syntax-recovery", "--checkout", work], capture_output=True, timeout=50)
        stale = replay()
        refused = json.loads(stale.stdout)
        assert stale.returncode == 1 and refused["verdict"] == "RECHECK" and refused["observation"] is None
        assert refused["programSha256"] == report["programSha256"] and refused["referenceRead"] is None
        assert "execution" not in refused and "manifest source pin" in refused["reason"]
        manifest_path.write_bytes(original_manifest)
        restored = replay()
        assert restored.returncode == run.returncode and restored.stdout == run.stdout
        route_control = {
            "@id":ns+output+"-route-control", "@type":"prov:Activity",
            "intervention":"CHANGE_ONLY_DESTINATION_ROUTE_DIGEST_THEN_RESTORE",
            "programSha256":report["programSha256"], "sourceId":via["sourceId"],
            "sourceNode":{"@id":"urn:hswm:kg:node:"+via["uid"]},
            "original":{"routeSha256":old_pin,"manifestSha256":hashlib.sha256(original_manifest).hexdigest(),
                        "cliOutputSha256":output,"verdict":report["verdict"]},
            "changed":{"routeSha256":stale_pin,"manifestSha256":hashlib.sha256(edited_manifest).hexdigest(),
                       "cliOutputSha256":hashlib.sha256(stale.stdout).hexdigest(),"verdict":refused["verdict"],
                       "hasReferenceRead":refused["referenceRead"] is not None,"hasObservation":refused["observation"] is not None,
                       "reason":refused["reason"]},
            "restored":{"routeSha256":old_pin,"cliOutputSha256":hashlib.sha256(restored.stdout).hexdigest(),
                        "verdict":json.loads(restored.stdout)["verdict"]}}
    low, high = follow["auditRangeAtBestFit"]
    return {"@context":{"@vocab":ns,"prov":"http://www.w3.org/ns/prov#"},
            "@id":ns+output,"@type":"prov:Activity",
            "prov:used":[{"@id":"urn:sha256:"+pin} for pin in pins],
            "executionRole":{"@id":report["executor"]},"criteriaOwner":{"@id":report["judge"]},
            "observationRole":{"@id":report["observer"]},"program":{"@id":"urn:hswm:kg:node:"+report["programUid"]},
            "routeControl":route_control,
            "basisRead":{"knowledge":{"@id":"urn:hswm:kg:node:"+reference["uid"]},
                        "relation":via["relation"],"sourceNode":{"@id":"urn:hswm:kg:node:"+via["uid"]},
                        "entry":via["entry"],"sourceId":via["sourceId"],"bundlePath":via["bundle"],
                        "bundleSha256":via["bundleSha256"],"authority":via["authority"],
                        "sourcePath":reference["path"],"sourceSha256":reference["sha256"],"bytesRead":reference["byteLength"]},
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
