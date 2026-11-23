#!/usr/bin/env python3
"""Describe and verify the archived routing prefix before any second-host placement."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import sys


EXPECTED_PREFIX = {"always_reasoned": (19, 38), "fixed_router": (19, 40)}
WIRE_PARTS = ("request.json", "request.body", "tokens.json", "response.json", "response.body")
CONTRACT = "hswm-routing-transfer-inputs/v1"


def digest(raw):
    return sha256(raw).hexdigest()


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def regular(path):
    require(stat.S_ISREG(path.stat(follow_symlinks=False).st_mode), f"Expected a regular file: {path.name}")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as handle:
        before = os.fstat(handle.fileno())
        require(stat.S_ISREG(before.st_mode), f"Expected a regular file: {path.name}")
        raw = handle.read()
        after = os.fstat(handle.fileno())
    final = path.stat(follow_symlinks=False)
    require(len(raw) == before.st_size and after.st_size == before.st_size and
            after.st_ctime_ns == before.st_ctime_ns == final.st_ctime_ns and
            (final.st_dev, final.st_ino) == (before.st_dev, before.st_ino),
            f"File changed while reading: {path.name}")
    return raw, before


def descriptor(path, relative):
    raw, info = regular(path)
    return {"path": relative, "bytes": len(raw), "sha256": digest(raw), "mode": stat.S_IMODE(info.st_mode)}, info


def private_directory(path):
    info = path.stat(follow_symlinks=False)
    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700,
            f"Expected a private real directory: {path.name}")


def native_store(path):
    """Name link groups by relative path so the same topology works on another filesystem."""
    files = []
    directories = []
    groups = {}

    def visit(current):
        private_directory(current)
        directories.append(current.relative_to(path).as_posix())
        for entry in sorted(current.iterdir()):
            if stat.S_ISDIR(entry.stat(follow_symlinks=False).st_mode):
                visit(entry)
                continue
            item, info = descriptor(entry, entry.relative_to(path).as_posix())
            require(item["mode"] == 0o400, "A frozen native file is not read-only")
            group = groups.setdefault((info.st_dev, info.st_ino), [])
            group.append((item, info.st_nlink))
            files.append(item)

    visit(path)
    for group in groups.values():
        require(all(nlink == len(group) for _, nlink in group), "Hardlink group extends outside its native store")
        if len(group) > 1:
            anchor = min(item["path"] for item, _ in group)
            for item, _ in group:
                item["hardlinkAnchor"] = anchor
    return {"directories": sorted(directories), "files": sorted(files, key=lambda item: item["path"])}


def collect(physical_root, original_root, original_checkout, plan_digest):
    root = physical_root.resolve(strict=True)
    private_directory(root)
    raw, plan_info = regular(root / "plan.json")
    plan = json.loads(raw)
    access = json.loads(regular(root / "access.json")[0])
    require(digest(raw) == plan_digest == access["planSha256"] and
            plan["contract"] == "hswm-live-routing-cost/v1" and plan["root"] == str(original_root) and len(plan["cases"]) == 30,
            "Archive does not bind the exact original plan")
    archive_access = {name: access[name] for name in ("planSha256", "expiresAt", "revoked")}
    require(type(archive_access["revoked"]) is bool and isinstance(archive_access["expiresAt"], str),
            "Invalid archived access metadata")
    artifacts = [{"path": "plan.json", "bytes": len(raw), "sha256": plan_digest, "mode": stat.S_IMODE(plan_info.st_mode)}]
    stores = {}
    wire_count = 0
    row_count = 0
    for arm, (rows, calls) in EXPECTED_PREFIX.items():
        child = root / arm
        for directory in (child, child / "rows", child / "wire", child / "stores"):
            private_directory(directory)
        child_plan = plan["children"][arm]
        require(child_plan["root"] == str(original_root / arm), "Original treatment root differs")
        for name in ("plan.json", "model.json", "frozen.json"):
            artifacts.append(descriptor(child / name, f"{arm}/{name}")[0])
        require(artifacts[-3]["sha256"] == child_plan["planSha256"], "Original treatment plan differs")
        row_files = sorted((child / "rows").iterdir())
        require(len(row_files) == rows and all(re.fullmatch(r"[A-Za-z0-9_-]+\.json", path.name) for path in row_files),
                "Unexpected archived evaluation row set")
        artifacts.extend(descriptor(path, f"{arm}/rows/{path.name}")[0] for path in row_files)
        names = {f"{i}-{suffix}" for i in range(1, calls + 1) for suffix in WIRE_PARTS}
        require({path.name for path in (child / "wire").iterdir()} == names, "Original wire files are incomplete or unexpected")
        artifacts.extend(descriptor(child / "wire" / name, f"{arm}/wire/{name}")[0] for name in sorted(names))
        row_count += rows
        wire_count += calls
        stores[arm] = native_store(child / "stores" / "frozen")

    implementation = root / "implementation"
    private_directory(implementation)
    require(len(plan["pins"]) == 425, "Original implementation pin count differs")
    pins = []
    seen = set()
    for pin in plan["pins"]:
        target = Path(pin["path"])
        require(target.is_absolute() and ".." not in target.parts and target.is_relative_to(original_checkout),
                "Original code pin is outside the nominated checkout")
        key = target.relative_to(original_checkout).as_posix()
        fingerprint = pin["sha256"]
        require(key not in seen and re.fullmatch(r"[a-f0-9]{64}", fingerprint), "Duplicate or invalid implementation pin")
        seen.add(key)
        stored, _ = descriptor(implementation / fingerprint, f"implementation/{fingerprint}")
        require(stored["sha256"] == fingerprint, "Archived implementation bytes differ from their pin")
        pins.append({"checkoutPath": key, "archivedFile": stored})

    return {"contract": CONTRACT, "originalPlanSha256": plan_digest, "originalArtifactRoot": str(original_root),
            "originalCheckout": str(original_checkout), "archivedAccessMetadata": archive_access,
            "evaluationRows": row_count, "providerResponses": wire_count, "artifacts": artifacts,
            "pinnedImplementation": sorted(pins, key=lambda item: item["checkoutPath"]), "nativeStores": stores}


def summary(layout):
    stores = layout["nativeStores"]
    return {
        "status": "ARCHIVED_INPUTS_VERIFIED", "manifestSha256": digest(encoded(layout)),
        "originalPlanSha256": layout["originalPlanSha256"], "evaluationRows": layout["evaluationRows"],
        "providerResponses": layout["providerResponses"], "artifactFiles": len(layout["artifacts"]),
        "artifactBytes": sum(item["bytes"] for item in layout["artifacts"]),
        "implementationPins": len(layout["pinnedImplementation"]),
        "pinnedImplementationBytes": sum(item["archivedFile"]["bytes"] for item in layout["pinnedImplementation"]),
        "stores": {name: {"files": len(store["files"]),
                          "bytes": sum(item["bytes"] for item in store["files"]),
                          "distinctFileBytes": sum(item["bytes"] for item in store["files"] if item.get("hardlinkAnchor", item["path"]) == item["path"])}
                   for name, store in stores.items()},
        "scope": "ORIGINAL_INPUTS_ONLY; NO SECOND-HOST ADMISSION OR TRANSPORT"
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    scan = commands.add_parser("scan", help="Read the original locator and show the verified input footprint")
    scan.add_argument("locator", type=Path)
    scan.add_argument("checkout", type=Path)
    scan.add_argument("--private-layout", action="store_true", help="Emit local paths and file digests for private comparison")
    verify = commands.add_parser("verify", help="Check bytes and hardlinks of a local replica against a pinned private layout")
    verify.add_argument("layout", type=Path)
    verify.add_argument("registered_manifest_sha256")
    verify.add_argument("replica", type=Path)
    args = parser.parse_args()
    if args.action == "scan":
        locator = json.loads(regular(args.locator)[0])
        origin = Path(locator["original_root"])
        layout = collect(origin, origin, args.checkout.resolve(strict=True), locator["original_plan_sha256"])
        print(json.dumps(layout if args.private_layout else summary(layout), sort_keys=True))
    else:
        expected = json.loads(regular(args.layout)[0])
        require(expected["contract"] == CONTRACT and digest(encoded(expected)) == args.registered_manifest_sha256,
                "Private layout differs from the registered digest")
        rebuilt = collect(args.replica, Path(expected["originalArtifactRoot"]), Path(expected["originalCheckout"]), expected["originalPlanSha256"])
        require(rebuilt == expected, "Replica differs from the pinned input bytes, modes or hardlinks")
        print(json.dumps({**summary(rebuilt), "status": "ARCHIVE_REPLICA_VERIFIED"}, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(error, file=sys.stderr)
        raise SystemExit(1) from error
