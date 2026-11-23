#!/usr/bin/env python3
"""Measure exact recovery at the pinned whole-map source cut."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from time import perf_counter

CONTRACT = "hswm-whole-map-retrieval-cost/v1"
HEX = re.compile(r"^[0-9a-f]{64}$")


def digest(raw):
    return sha256(raw).hexdigest()


def encode(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def tree(repo, cut):
    raw = subprocess.check_output(["git", "-C", repo, "ls-tree", "-rz", "--full-tree", cut])
    rows = []
    for entry in raw.split(b"\0"):
        if not entry:
            continue
        identity, path = entry.split(b"\t", 1)
        mode, kind, oid = identity.decode("ascii").split()
        if kind == "blob":
            rows.append({"path": path.decode(), "mode": mode, "git_blob_oid": oid})
    return rows, len(raw)


class Blobs:
    """Fetch and hash blob bytes by exact OID, with per-session reuse."""
    def __init__(self, repo):
        self.repo = repo
        self.observed = {}
        self.length = 0

    def __enter__(self):
        self.proc = subprocess.Popen(
            ["git", "-C", self.repo, "cat-file", "--batch"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        )
        return self

    def __exit__(self, error, *unused):
        self.proc.stdin.close()
        self.proc.stdout.close()
        code = self.proc.wait(timeout=30)
        if error is None:
            require(code == 0, "Git blob reader failed")

    def measure(self, oid):
        if oid in self.observed:
            return self.observed[oid]
        require(re.fullmatch(r"[0-9a-f]{40}", oid), "Invalid Git blob ID")
        self.proc.stdin.write(oid.encode() + b"\n")
        self.proc.stdin.flush()
        header = self.proc.stdout.readline().split()
        require(len(header) == 3 and header[0].decode() == oid and header[1] == b"blob", "Missing exact Git blob")
        size = int(header[2])
        remaining = size
        h = sha256()
        while remaining:
            chunk = self.proc.stdout.read(min(1 << 20, remaining))
            require(bool(chunk), "Truncated blob")
            h.update(chunk)
            remaining -= len(chunk)
        require(self.proc.stdout.read(1) == b"\n", "Missing Git batch delimiter")
        self.observed[oid] = (h.hexdigest(), size)
        self.length += size
        return self.observed[oid]


def index_rows(rows):
    by_path = {row["path"]: row for row in rows}
    by_digest = defaultdict(list)
    for row in rows:
        by_digest[row["sha256"]].append(row)
    require(len(by_path) == len(rows), "Duplicate path in index")
    return by_path, by_digest


def flat_lookup(index, query):
    paths, content = index
    kind, key = query
    if kind == "content":
        return content.get(key, [])
    if kind == "all":
        return list(paths.values())
    return [paths[key]] if key in paths else []


def build_hierarchy(catalog, directory, catalog_digest):
    directory.mkdir(mode=0o700)
    directory_nodes = {}
    for ordinal, row in enumerate(catalog["rows"]):
        parts = row["path"].split("/")
        require(all(part not in ("", ".", "..") for part in parts), "Unsafe path in catalogue")
        parent = directory_nodes
        for part in parts[:-1]:
            parent = parent.setdefault("dirs", {}).setdefault(part, {})
        parent.setdefault("rows", []).append([ordinal, row])

    stored_bytes = 0
    stored_nodes = 0

    def store(value):
        nonlocal stored_bytes, stored_nodes
        data = encode(value)
        pin = digest(data)
        item = directory / (pin + ".json")
        if not item.exists():
            item.write_bytes(data)
            stored_bytes += len(data)
            stored_nodes += 1
        return pin

    def seal(node):
        dirs = {name: seal(child) for name, child in node.get("dirs", {}).items()}
        return store({"directories": dirs, "rows": node.get("rows", [])})

    content_entries = defaultdict(lambda: defaultdict(list))
    for row in catalog["rows"]:
        content_entries[row["sha256"][:2]][row["sha256"]].append(row["path"])
    root = store({
        "sourceRevision": catalog["source_revision"], "catalogueSha256": catalog_digest,
        "paths": seal(directory_nodes),
        "metadata": store({key: value for key, value in catalog.items() if key != "rows"}),
        "contentBuckets": {prefix: store(entries) for prefix, entries in sorted(content_entries.items())},
    })
    return root, stored_bytes, stored_nodes


class Hierarchy:
    def __init__(self, directory, root, catalogue_sha):
        self.directory = directory
        self.cache = {}
        self.bytes = 0
        self.root = self.load(root)
        require(self.root["catalogueSha256"] == catalogue_sha, "Hierarchy belongs to a different source cut")

    def load(self, pin):
        require(HEX.fullmatch(pin), "Invalid shard digest")
        if pin not in self.cache:
            raw = (self.directory / (pin + ".json")).read_bytes()
            require(digest(raw) == pin, "Shard bytes differ from pinned digest")
            self.cache[pin] = json.loads(raw)
            self.bytes += len(raw)
        return self.cache[pin]

    def _walk(self, pin):
        node = self.load(pin)
        yield from node["rows"]
        for child in node["directories"].values():
            yield from self._walk(child)

    def path(self, name):
        bits = name.split("/")
        current = self.load(self.root["paths"])
        for folder in bits[:-1]:
            pin = current["directories"].get(folder)
            if pin is None:
                return []
            current = self.load(pin)
        return [row for _, row in current["rows"] if row["path"] == name]

    def lookup(self, query):
        kind, key = query
        if kind == "all":
            return [row for _, row in sorted(self._walk(self.root["paths"]), key=lambda item: item[0])]
        if kind == "path":
            return self.path(key)
        pin = self.root["contentBuckets"].get(key[:2])
        if pin is None:
            return []
        paths = self.load(pin).get(key, [])
        rows = [row for path in paths for row in self.path(path)]
        require(len(rows) == len(paths) and all(row["sha256"] == key for row in rows), "Content index does not round trip")
        return rows


def workload_plan(owner):
    content = index_rows(owner["rows"])[1]
    aliases = sorted(key for key, rows in content.items() if len(rows) > 1)[:24]
    anchors = [("path", item["selected_path"]) for item in owner["anchor_resolutions"]]
    require(len(anchors) > 1 and aliases, "Expected an anchor workload and real content aliases")
    absent_path = "absent-" + digest(b"hswm-whole-map-recovery")
    absent_hash = digest(b"hswm-whole-map-absent-content")
    require(all(row["path"] != absent_path and row["sha256"] != absent_hash for row in owner["rows"]), "Missing control is present")
    return {
        "one_anchor": anchors[:1],
        "all_anchor_occurrences": [*anchors, ("path", absent_path)],
        "content_aliases": [*[("content", sha) for sha in aliases], ("content", absent_hash)],
        "entire_catalogue": [("all", "")],
    }


def load_answers(lookup, queries, blobs):
    answers = []
    for query in queries:
        rows = []
        for row in lookup(query):
            verified = blobs.measure(row["git_blob_oid"])
            require(verified == (row["sha256"], row["bytes"]), "Restored source differs from declared identity")
            rows.append({key: row[key] for key in ("path", "mode", "git_blob_oid", "sha256", "bytes")})
        answers.append(rows)
    return answers


def answer_evidence(whole, flat, hierarchical):
    require(flat == hierarchical, "Hierarchy changed the catalogue's ordered result")
    whole_identity = [sorted(rows, key=lambda row: row["path"]) for rows in whole]
    flat_identity = [sorted(rows, key=lambda row: row["path"]) for rows in flat]
    require(whole_identity == flat_identity, "An index changed the exact source identities")
    return {
        "answerSha256": digest(encode(flat)),
        "sourceIdentitySha256": digest(encode(whole_identity)),
        "nativeGitOrderMatchesCatalogue": whole == flat,
    }


def measure(repo, catalogue_file, expected_sha, output):
    raw = catalogue_file.read_bytes()
    require(digest(raw) == expected_sha, "Catalogue bytes differ from their expected hash")
    catalogue = json.loads(raw)
    cut = catalogue["source_revision"]
    require(re.fullmatch(r"[0-9a-f]{40}", cut), "Invalid source cut")
    require(catalogue["tracked_paths"] == len(catalogue["rows"]), "Tracked path inventory is incomplete")
    plan = workload_plan(catalogue)
    output.mkdir(mode=0o700)
    plan_payload = encode({"contract": CONTRACT, "sourceRevision": cut, "catalogueSha256": expected_sha, "workloads": plan})
    (output / "frozen-plan.json").write_bytes(plan_payload)
    started = perf_counter()
    compact_flat = encode(catalogue)
    flat_pin = digest(compact_flat)
    flat_file = output / "flat.json"
    flat_file.write_bytes(compact_flat)
    flat_build_ms = (perf_counter() - started) * 1000
    started = perf_counter()
    root, index_bytes, index_nodes = build_hierarchy(catalogue, output / "hierarchy", expected_sha)
    build_ms = (perf_counter() - started) * 1000
    validation = Hierarchy(output / "hierarchy", root, expected_sha)
    restored = validation.load(validation.root["metadata"]) | {"rows": validation.lookup(("all", ""))}
    require(restored == catalogue, "Hierarchy did not preserve all original fields and row order")

    results = {}
    for name, queries in plan.items():
        readings = {}
        started = perf_counter()
        with Blobs(repo) as blobs:
            raw_rows, tree_bytes = tree(repo, cut)
            for row in raw_rows:
                row["sha256"], row["bytes"] = blobs.measure(row["git_blob_oid"])
            index = index_rows(raw_rows)
            baseline = load_answers(lambda query: flat_lookup(index, query), queries, blobs)
            readings["whole_source"] = {"indexBytes": tree_bytes, "sourceBytes": blobs.length, "uniqueBlobs": len(blobs.observed)}
        readings["whole_source"]["elapsedMs"] = (perf_counter() - started) * 1000

        started = perf_counter()
        flat_bytes = flat_file.read_bytes()
        require(digest(flat_bytes) == flat_pin, "Flat catalogue changed during the run")
        with Blobs(repo) as blobs:
            index = index_rows(json.loads(flat_bytes)["rows"])
            flat = load_answers(lambda query: flat_lookup(index, query), queries, blobs)
            readings["flat_index"] = {"indexBytes": len(flat_bytes), "sourceBytes": blobs.length, "uniqueBlobs": len(blobs.observed)}
        readings["flat_index"]["elapsedMs"] = (perf_counter() - started) * 1000

        started = perf_counter()
        hierarchical = Hierarchy(output / "hierarchy", root, expected_sha)
        with Blobs(repo) as blobs:
            resolved = load_answers(hierarchical.lookup, queries, blobs)
            readings["hierarchical_index"] = {"indexBytes": hierarchical.bytes, "sourceBytes": blobs.length,
                "uniqueBlobs": len(blobs.observed), "shardsRead": len(hierarchical.cache)}
        readings["hierarchical_index"]["elapsedMs"] = (perf_counter() - started) * 1000
        results[name] = {"queries": len(queries), "pathsReturned": sum(map(len, flat)),
            "emptyAnswers": sum(not answer for answer in flat), **answer_evidence(baseline, flat, resolved),
            "measurements": readings}
        print("Verified " + name, flush=True)

    # Direct Git lookup remains a strong control when callers already know exact paths.
    for name in ("one_anchor", "all_anchor_occurrences"):
        wanted = [path for _, path in plan[name]]
        started = perf_counter()
        raw = subprocess.check_output(["git", "-C", repo, "--literal-pathspecs", "ls-tree", "-rz", "--full-tree", cut, "--", *wanted])
        with Blobs(repo) as blobs:
            direct = {}
            for entry in filter(None, raw.split(b"\0")):
                identity, path = entry.split(b"\t", 1)
                mode, kind, oid = identity.decode("ascii").split()
                require(kind == "blob", "Expected exact source paths")
                content, size = blobs.measure(oid)
                direct[path.decode()] = {"path": path.decode(), "mode": mode, "git_blob_oid": oid, "sha256": content, "bytes": size}
            answers = [[direct[path]] if path in direct else [] for path in wanted]
            require(digest(encode(answers)) == results[name]["answerSha256"], "Direct Git control changed source recovery")
            results[name]["directGitControl"] = {"indexBytes": len(raw), "sourceBytes": blobs.length,
                "uniqueBlobs": len(blobs.observed), "elapsedMs": (perf_counter() - started) * 1000}

    result = {"contract": CONTRACT, "status": "EXACT_SOURCE_RECOVERY_MEASURED", "sourceRevision": cut,
        "planSha256": digest(plan_payload), "catalogueSha256": expected_sha,
        "hierarchy": {"rootSha256": root, "storedBytes": index_bytes, "nodes": index_nodes, "buildMs": build_ms},
        "flat": {"sha256": flat_pin, "storedBytes": len(compact_flat), "buildMs": flat_build_ms},
        "measurements": results, "modelCalls": 0,
        "accounting": "LOGICAL_INDEX_AND_UNIQUE_SOURCE_PAYLOAD_BYTES_PER_SESSION_NO_OS_CACHE_CLAIM"}
    (output / "report.json").write_bytes(encode(result))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("catalogue", type=Path)
    parser.add_argument("catalogue_sha256")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = measure(args.repo, args.catalogue, args.catalogue_sha256, args.output)
    print(json.dumps({"status": result["status"], "measurements": result["measurements"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
