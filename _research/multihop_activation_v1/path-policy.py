"""Build the October policy interpreter from Git and run the isolated path intervention."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
RUNTIME = Path("src/hswm/effect-runtime")
REVISION = "5edffc984337050b63afe8093c88115886324a1a"
PROTOCOL = "fbbae9cf9380b76afe3c21b013cee5e51d58e9b7"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hswm", type=Path, required=True, help="trusted checkout with owner-local archive and installed dependencies")
    args = parser.parse_args()
    home = args.hswm.resolve()
    protocol = HERE / "path-policy-protocol.md"
    frozen = subprocess.check_output(["git", "-C", REPO, "show", f"{PROTOCOL}:{protocol.relative_to(REPO)}"])
    if protocol.read_bytes() != frozen:
        raise ValueError("path intervention protocol differs from its pinned revision")
    paths = [RUNTIME / p for p in ["src", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"]]
    raw = subprocess.check_output(["git", "-C", REPO, "archive", "--format=tar", REVISION, "--", *paths])
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        with tarfile.open(fileobj=io.BytesIO(raw)) as files:
            files.extractall(root, filter="data")
        package = root / RUNTIME
        # Bin aliases do not change the locked third-party dependencies.
        def dependencies(lockfile):
            return {k: v for k, v in json.loads(lockfile.read_bytes())["packages"].items() if k}
        if dependencies(package / "package-lock.json") != dependencies(home / RUNTIME / "package-lock.json"):
            raise ValueError("historical dependency lock differs")
        (package / "node_modules").symlink_to(home / RUNTIME / "node_modules", target_is_directory=True)
        compiler = package / "node_modules/.bin/tsc"
        locked = dependencies(package / "package-lock.json")
        for name in ("typescript", "effect"):
            installed = json.loads((package / "node_modules" / name / "package.json").read_bytes())
            if installed["version"] != locked["node_modules/" + name]["version"]:
                raise ValueError(f"historical {name} version differs")
        config = package / "path.tsconfig.json"
        config.write_text(json.dumps({"extends": "./tsconfig.build.json", "include": [
            "src/semantic-context-domain.ts", "src/semantic-context-activation-domain.ts"]}))
        subprocess.run([compiler, "-p", config], check=True)
        subprocess.run(["node", HERE / "path-policy.mjs", home / ".hswm-local/multihop-activation-2026-10-24",
                        package, hashlib.sha256(frozen).hexdigest()], check=True)


if __name__ == "__main__":
    main()
