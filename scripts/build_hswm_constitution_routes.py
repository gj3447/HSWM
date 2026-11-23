#!/usr/bin/env python3
"""Stage constitution navigation links to existing source-bound bundles."""
import argparse
from collections import deque
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
from subprocess import check_output

MANIFEST = "ontology/workspace/HSWM_WORKSPACE.v1.json"
DESTINATIONS = {
    "state": ("wolfram-engine-review", "world-model"),
    "learning": ("judgment-gain", "evidence-next", "evidence-decisions"),
    "assurance": (
        "completion-foundations", "validation-frontier", "seminar-evidence",
        "routing-cost-measurement", "routing-cost-placement",
    ),
}


def digest(raw):
    return sha256(raw).hexdigest()


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def reachable(entries, start):
    visited = {start}
    pending = deque([start])
    while pending:
        entry = entries[pending.popleft()]
        for route in entry.get("anchor_routes", []):
            target = route["entry"]
            require(target in entries, f"Unregistered destination: {target}")
            if target not in visited:
                visited.add(target)
                pending.append(target)
    return visited


def prepare(checkout, git_root, predecessor, version):
    checkout = checkout.resolve()
    inputs = {}
    outputs = {}
    placements = []

    def load(path):
        relative = PurePosixPath(path)
        require(not relative.is_absolute() and ".." not in relative.parts, "Expected a repository-relative source path")
        source = (checkout / path).resolve(strict=True)
        require(source.is_relative_to(checkout) and source.is_file(), f"Source is outside its checkout: {path}")
        raw = source.read_bytes()
        mark = digest(raw)
        require(inputs.setdefault(path, mark) == mark, f"Source changed during preparation: {path}")
        return json.loads(raw), raw

    manifest, _ = load(MANIFEST)
    entries = {entry["id"]: entry for entry in manifest["entries"]}
    require(len(entries) == len(manifest["entries"]), "Workspace entry IDs must be unique")
    before = reachable(entries, "constitution")
    changed_modules = {}

    for module, candidates in DESTINATIONS.items():
        missing = [entry for entry in candidates if entry in entries and entry not in before]
        if not missing:
            continue
        module_entry = entries[f"constitution-{module}"]
        old_path = f"ontology/workspace/constitution/{module}.v3.json"
        require(module_entry["bundle"] == old_path, f"Unexpected current version for {module}")
        bundle, old_bytes = load(old_path)
        historical = check_output(
            ["git", "-C", str(git_root), "show", f"{predecessor}:{old_path}"]
        )
        require(historical == old_bytes, f"Module {module} differs from its declared predecessor")
        old_sha = digest(old_bytes)
        node = next(node for node in bundle["nodes"] if node["uid"] == bundle["bundle_uid"])
        require(node["properties"]["authority_class"] == "SECONDARY_AI", "Expected a secondary navigation module")
        node["properties"].update(
            source_revision=f"2026-11-23-navigation-reachability-v{version}",
            predecessor_bundle_path=old_path,
            predecessor_bundle_git_revision=predecessor,
            predecessor_bundle_sha256=old_sha,
        )
        existing_uids = {anchor["uid"] for anchor in bundle["anchors"]} | {n["uid"] for n in bundle["nodes"]}
        routes = module_entry.setdefault("anchor_routes", [])

        for entry_id in missing:
            entry = entries[entry_id]
            require(entry.get("projection_profile") != "SOURCE_ONLY", f"Unsupported destination: {entry_id}")
            target, raw = load(entry["bundle"])
            uid = target["bundle_uid"]
            root_nodes = [item for item in target["nodes"] if item["uid"] == uid]
            require(len(root_nodes) == 1 and uid not in existing_uids, f"Ambiguous or repeated target: {entry_id}")
            root = root_nodes[0]
            require("AbstractNode" in root["labels"] and isinstance(root["properties"].get("name"), str),
                    f"Invalid root role for {entry_id}")
            labels = root["labels"]
            target_sha = digest(raw)
            bundle["anchors"].append({"uid": uid, "name": root["properties"]["name"], "required_labels": labels})
            bundle["relations"].append({
                "from_uid": bundle["bundle_uid"], "to_uid": uid, "type": "HAS_CONCEPT",
                "authority_class": "SECONDARY_AI", "scope": "TOPIC_NAVIGATION", "status": "PROPOSED",
            })
            routes.append({"uid": uid, "entry": entry_id, "sha256": target_sha})
            placements.append({"module": module, "entry": entry_id, "uid": uid, "sha256": target_sha,
                               "targetPath": entry["bundle"], "requiredLabels": labels})
            existing_uids.add(uid)

        bundle["expected_counts"] = {key: len(bundle[key]) for key in ("nodes", "anchors", "relations")}
        path = f"ontology/workspace/constitution/{module}.v{version}.json"
        require(not (checkout / path).exists(), f"New bundle already exists: {path}")
        outputs[path] = encode(bundle)
        changed_modules[module_entry["id"]] = (old_sha, digest(outputs[path]))
        module_entry["bundle"] = path

    require(bool(placements), "No unconnected navigation entries in scope")
    for entry in entries.values():
        for route in entry.get("anchor_routes", []):
            if route["entry"] not in changed_modules:
                continue
            old_sha, current_sha = changed_modules[route["entry"]]
            require(route["sha256"] == old_sha, f"Stale incoming anchor: {entry['id']} -> {route['entry']}")
            route["sha256"] = current_sha

    after = reachable(entries, "constitution")
    absent = [entry for entry in entries if entry not in after and entries[entry].get("projection_profile") != "SOURCE_ONLY"]
    require(not absent, "Entries still lack a path: " + ", ".join(absent))
    outputs[MANIFEST] = encode(manifest)
    return outputs, {"inputs": inputs, "outputs": {path: digest(data) for path, data in outputs.items()},
                     "placements": placements, "entries": len(entries), "reachableBefore": len(before),
                     "reachableAfter": len(after), "sourceOnly": sorted(set(entries) - after)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path, required=True)
    parser.add_argument("--git-root", type=Path, required=True)
    parser.add_argument("--predecessor", required=True)
    parser.add_argument("--version", type=int, choices=(4, 5), required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    outputs, report = prepare(args.checkout, args.git_root, args.predecessor, args.version)
    args.output.mkdir(mode=0o700)
    for path, raw in outputs.items():
        target = args.output / path
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as destination:
            destination.write(raw)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
