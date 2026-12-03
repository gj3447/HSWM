"""Materialize the unmodified Python runtime files from public wheels on managed bulk storage.

The full CPU wheel remains pinned and available. Only PyTorch's C++ build headers
are omitted from the runtime tree. This comparison uses eager CPU inference.
"""

import argparse
import base64
import csv
import hashlib
import json
import os
import stat
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath

TORCH_SHA = "5b6ae523bfb67088a17ca7734d131548a2e60346c622621e4248ed09dd0790cc"


def local_path(name):
    path = PurePosixPath(name)
    if not path.parts or path.is_absolute() or ".." in path.parts or "\\" in name:
        raise ValueError(f"Unexpected wheel path: {name}")
    if len(path.parts) > 2 and path.parts[0].endswith(".data") and path.parts[1] in {"purelib", "platlib"}:
        path = PurePosixPath(*path.parts[2:])
    return Path(*path.parts)


def extract(wheel, site):
    with zipfile.ZipFile(wheel) as archive:
        infos = [i for i in archive.infolist() if not i.is_dir()]
        records = [i for i in infos if i.filename.endswith(".dist-info/RECORD")]
        if len(records) != 1:
            raise ValueError("Expected one wheel RECORD")
        manifest = {
            name: (checksum, size)
            for name, checksum, size in csv.reader(archive.read(records[0]).decode().splitlines())
        }
        entries = []
        for info in infos:
            target = site / local_path(info.filename)
            if wheel.name.startswith("torch-") and info.filename.startswith("torch/include/"):
                continue
            if stat.S_ISLNK(info.external_attr >> 16) or info.filename not in manifest:
                raise ValueError(f"Unexpected wheel entry {info.filename}")
            entries.append((info, target))
        for directory in sorted({target.parent for _, target in entries}):
            directory.mkdir(parents=True, exist_ok=True)

        def copy_one(entry):
            info, target = entry
            checksum, size = manifest[info.filename]
            if not checksum and info != records[0]:
                raise ValueError(f"Missing upstream checksum: {info.filename}")
            algorithm, _, expected = checksum.partition("=")
            hasher = hashlib.new(algorithm or "sha256")
            if size and int(size) != info.file_size:
                raise ValueError(f"Size mismatch: {info.filename}")
            with archive.open(info) as src, target.open("xb") as out:
                while chunk := src.read(1024 * 1024):
                    hasher.update(chunk)
                    out.write(chunk)
            if expected and base64.urlsafe_b64encode(hasher.digest()).decode().rstrip("=") != expected:
                raise ValueError(f"RECORD hash mismatch: {info.filename}")
            if info.external_attr >> 16 & 0o111:
                os.chmod(target, 0o755)

        with ThreadPoolExecutor(max_workers=12) as pool:
            list(pool.map(copy_one, entries))
        return len(entries)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wheel-dir", type=Path, required=True)
    parser.add_argument("--site", type=Path, required=True)
    args = parser.parse_args()
    wheels = sorted(args.wheel_dir.glob("*.whl"))
    torch = [w for w in wheels if w.name.startswith("torch-")]
    if len(torch) != 1:
        raise ValueError("Expected one CPU torch wheel")
    with torch[0].open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != TORCH_SHA:
            raise ValueError("CPU torch wheel SHA mismatch")
    args.site.mkdir(mode=0o700)
    for wheel in wheels:
        count = extract(wheel, args.site)
        print(json.dumps({"wheel": wheel.name, "runtimeFiles": count}), flush=True)


if __name__ == "__main__":
    main()
