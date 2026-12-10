"""Rebuild the archived native evidence selector and replay the registered two-factor comparison."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PKG = Path("src/hswm/effect-runtime")
REV = "06f54aa6163ff65d938ecdc4e4400e5255b3ea0c"
PROTOCOL = "a276de7060e8ca672b0f0ae59a07527d63fbeee3c8d90d66ae96bb59def92017"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="owner-local completed evidence study")
    args = parser.parse_args()
    if hashlib.sha256((HERE / "evidence-selection-protocol.md").read_bytes()).hexdigest() != PROTOCOL:
        raise ValueError("registered comparison differs")
    sources = [str(PKG / p) for p in ("src", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json")]
    sealed = subprocess.check_output(["git", "-C", ROOT, "archive", REV, "--", *sources])
    with tempfile.TemporaryDirectory() as temp:
        base = Path(temp)
        with tarfile.open(fileobj=io.BytesIO(sealed)) as files:
            files.extractall(base, filter="data")
        pkg = base / PKG
        def dependencies(lock):
            return {k: v for k, v in json.loads(lock.read_bytes())["packages"].items() if k}
        if dependencies(pkg / "package-lock.json") != dependencies(ROOT / PKG / "package-lock.json"):
            raise ValueError("historical dependency lock differs")
        (pkg / "node_modules").symlink_to((ROOT / PKG / "node_modules").resolve(), target_is_directory=True)
        config = pkg / "selection.tsconfig.json"
        config.write_text(json.dumps({"extends": "./tsconfig.build.json", "include": ["src/semantic-context-evidence-example.ts"]}))
        subprocess.run([pkg / "node_modules/.bin/tsc", "-p", config], check=True)
        # The native file-layer recovery may initialize directories. Open only private temporary copies.
        snapshots = base / "snapshots"
        snapshots.mkdir()
        archive = args.archive.resolve()
        for arm in ("frozen", "trained"):
            # Journal slots and objects share inodes in each native store.
            subprocess.run(["cp", "-a", "--", archive / arm, snapshots / arm], check=True)
        subprocess.run(["node", HERE / "evidence-selection.mjs", archive, snapshots, pkg, REV, PROTOCOL], check=True)


if __name__ == "__main__":
    main()
