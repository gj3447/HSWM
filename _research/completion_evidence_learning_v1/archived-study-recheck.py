#!/usr/bin/env python3
"""Replay a saved completion-evidence checker with its archived code and npm lock."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory

PACKAGES = ("effect", "fast-check", "pure-rand")
MATCHED_PROFILE = "hswm-completion-evidence-study/v4"
PROFILES = {"hswm-completion-evidence-study/v2", "hswm-completion-evidence-study/v3", MATCHED_PROFILE}
STUDY = Path("_research/completion_evidence_learning_v1")
NATIVE = Path("src/hswm/effect-runtime")
SNAPSHOT_METADATA = ("plan.json", "access.json", "summary.json", "pre-evaluation.json")


def need(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unpack_locked_module(lock, cache, native, name, temporary):
    meta = lock["packages"]["node_modules/" + name]
    algorithm, base64_digest = meta["integrity"].split("-", 1)
    key = base64.b64decode(base64_digest, validate=True).hex()
    need(algorithm == "sha512" and len(key) == 128, f"Unsupported npm integrity value: {name}")
    cached = cache / "content-v2" / algorithm / key[:2] / key[2:4] / key[4:]
    need(cached.is_file(), f"Archived lock's npm package is not cached: {name}")
    raw = cached.read_bytes()
    need(hashlib.new(algorithm, raw).hexdigest() == key, f"Cached npm archive differs from the lock: {name}")
    unpack = temporary / ("unpack-" + name)
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        entries = archive.getmembers()
        need(all(Path(item.name).parts[:1] == ("package",) and (item.isfile() or item.isdir()) for item in entries),
             f"Unexpected npm archive entries: {name}")
        archive.extractall(unpack, filter="data")
    target = native / "node_modules" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(unpack / "package", target)
    need(json.loads((target / "package.json").read_bytes())["version"] == meta["version"],
         f"Unpacked npm version differs from the lock: {name}")
    return {"name": name, "version": meta["version"], "integrity": meta["integrity"]}


def mirror_pins(study, workspace, mirror, pins, source_plan=None):
    mapping = {}
    restored = 0
    for pin in pins:
        path = Path(pin["path"])
        need(path.is_absolute() and ".." not in path.parts,
             f"Pin lies outside the archived source projects: {path}")
        if path.is_relative_to(workspace):
            relative = path.relative_to(workspace.parent)
        elif source_plan is not None and path == source_plan:
            relative = Path("source-provenance") / "v3-plan.json"
        else:
            need(source_plan is None and path.is_relative_to(workspace.parent / "USL"), f"Unexpected archived source project: {path}")
            relative = path.relative_to(workspace.parent)
        expected = pin["sha256"]
        need(isinstance(expected, str) and re.fullmatch(r"[a-f0-9]{64}", expected), f"Invalid archived pin hash: {relative}")
        blob = study / "implementation" / expected
        if blob.is_file():
            data = blob.read_bytes()
            target = mirror / relative
            need(digest(data) == expected, f"Archived implementation blob is corrupt: {relative}")
            if path == source_plan:
                inherited = json.loads(data)
                need(inherited["contract"] == "hswm-completion-evidence-study/v3" and Path(inherited["root"]) == path.parent,
                     "Archived source plan is not the declared v3 study")
            if target.exists():
                need(digest(target.read_bytes()) == expected, f"Archived code and lock disagree: {relative}")
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            restored += 1
        else:
            need(source_plan is None and path.suffix == ".pdf" and path.is_file() and digest(path.read_bytes()) == expected,
                 f"Missing archived pin: {relative}")
            target = path
        mapping[str(path)] = str(target)
    return mapping, restored


def recheck(study, workspace, npm_cache, activation_effects=False, exploration_support=False):
    study = study.resolve(strict=True)
    metadata = {name: (study / name).read_bytes() for name in SNAPSHOT_METADATA}
    plan = json.loads(metadata["plan.json"])
    need(plan["contract"] in PROFILES, "Unsupported archived study profile")
    matched = plan["contract"] == MATCHED_PROFILE
    # The v4 archive can outlive its original build directory. Exact package
    # lock and implementation pins still bind the historical path below.
    workspace = workspace.resolve(strict=not matched)
    if activation_effects:
        need(not matched, "The original activation-effects audit uses the v2/v3 controls")
    if exploration_support:
        need(plan["contract"] == "hswm-completion-evidence-study/v3", "Exploration support uses the archived v3 TRAIN schedule")
    need(Path(plan["root"]).resolve() == study, "Study differs from the recorded artifact root")
    plan_sha = digest(metadata["plan.json"])
    need(json.loads(metadata["access.json"])["planSha256"] == plan_sha, "Archived access and plan hashes differ")
    pins = plan["pins"]
    need(len(pins) > 0 and len({pin["path"] for pin in pins}) == len(pins), "Missing or duplicated source pins")
    source_plan = None
    if matched:
        source_sha = plan["sourceStudyPlanSha256"]
        foreign = [pin for pin in pins if not Path(pin["path"]).is_relative_to(workspace)]
        need(len(foreign) == 1 and foreign[0]["sha256"] == source_sha and Path(foreign[0]["path"]).name == "plan.json",
             "Matched study must bind exactly its archived v3 source plan")
        source_plan = Path(foreign[0]["path"])
    lock_pin = next(pin for pin in pins if Path(pin["path"]) == workspace / NATIVE / "package-lock.json")
    lock_sha = lock_pin["sha256"]
    need(isinstance(lock_sha, str) and re.fullmatch(r"[a-f0-9]{64}", lock_sha), "Invalid archived npm lock hash")
    lock_bytes = (study / "implementation" / lock_sha).read_bytes()
    need(digest(lock_bytes) == lock_sha, "Archived npm lock differs from its pin")
    lock = json.loads(lock_bytes)
    expected = json.loads((study.parent / "check.json").read_bytes())

    with TemporaryDirectory(prefix="hswm-pinned-study-") as directory:
        temporary = Path(directory)
        mirror = temporary / "sources"
        hswm = mirror / workspace.name
        native = hswm / NATIVE
        versions = [unpack_locked_module(lock, npm_cache, native, name, temporary) for name in PACKAGES]
        mapping, restored = mirror_pins(study, workspace, mirror, pins, source_plan)
        for path in (hswm, mirror / "USL"):
            if path.is_dir() and not (path / "package.json").exists():
                (path / "package.json").write_text('{"type":"module"}\n', encoding="utf-8")
        audit_config = {"mirror": str(mirror), "study": str(study), "nodeVersion": plan["nodeVersion"],
                        "check": str(hswm / STUDY / "check.mjs"), "pins": mapping}
        additional = {}
        for enabled, name, filename in (
            (activation_effects, "activationEffects", "activation-effect-audit.mjs"),
            (exploration_support, "explorationSupport", "activation-exploration-audit.mjs"),
        ):
            if enabled:
                supplemental = hswm / STUDY / filename
                need(not supplemental.exists(), "The supplemental analysis would overwrite an archived module")
                shutil.copyfile(Path(__file__).with_name(filename), supplemental)
                additional[name] = str(supplemental)
        if additional:
            audit_config.update(additional, expectedAudit=expected)
        config = temporary / "audit.json"
        config.write_text(json.dumps(audit_config), encoding="utf-8")
        runner = Path(__file__).with_name("archived-study-recheck-runner.mjs").resolve()
        env = {key: value for key, value in os.environ.items() if key not in {"NODE_OPTIONS", "NODE_PATH"}}
        result = subprocess.run(["node", str(runner), str(config)], cwd=hswm, env=env, timeout=120,
                                capture_output=True, text=True, check=False)
        need(result.returncode == 0, result.stderr or "Archived native checker failed")
        replay = json.loads(result.stdout)
        need(replay["audit"] == expected, "Replayed native result differs from the original check report")
        need(replay["verifiedReadPins"] == len(pins), "Archived checker did not verify every recorded pin")
    need(all((study / name).read_bytes() == value for name, value in metadata.items()),
         "Archived study metadata changed while rechecking")
    return { "status": "ARCHIVED_NATIVE_CHECK_REPRODUCED", "planSha256": plan_sha,
             "nodeVersion": plan["nodeVersion"], "pins": len(pins), "restoredBlobs": restored,
             "verifiedDirectSources": len(pins) - restored, "packages": versions, "audit": replay["audit"],
             "identicalToArchivedCheck": True, "loadedFilesInsideMirror": replay["loadedFilesInsideMirror"],
             "providerCalls": 0, **{name: replay[name] for name in additional} }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path, help="archived study directory with implementation snapshots")
    parser.add_argument("--workspace", type=Path, default=Path.cwd(), help="original source workspace path (v4 can restore an absent workspace)")
    parser.add_argument("--npm-cache", type=Path, default=Path.home() / ".npm/_cacache",
                        help="original lock's local npm cache, with no downloads")
    parser.add_argument("--activation-effects", action="store_true",
                        help="compare the first differing observable step after rechecking the archive")
    parser.add_argument("--exploration-support", action="store_true",
                        help="check possible post-TRAIN choices on the archived v3 input anchors")
    options = parser.parse_args()
    print(json.dumps(recheck(options.study, options.workspace, options.npm_cache,
                             options.activation_effects, options.exploration_support), indent=2))
