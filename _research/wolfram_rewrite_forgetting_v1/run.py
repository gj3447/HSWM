#!/usr/bin/env python3
"""Build and run SetReplace's pinned pure C++ hypergraph rewriting core."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path


PIN = "3249e17801931fdd24e3a9f6269443b86d5479ac"
HERE = Path(__file__).resolve().parent
CORE = (
    "AtomsIndex.cpp",
    "HypergraphMatcher.cpp",
    "HypergraphSubstitutionSystem.cpp",
    "Parallelism.cpp",
    "TokenEventGraph.cpp",
)
HEADERS = (
    "AtomsIndex.hpp",
    "HypergraphMatcher.hpp",
    "HypergraphSubstitutionSystem.hpp",
    "IDTypes.hpp",
    "Parallelism.hpp",
    "Rule.hpp",
    "TokenEventGraph.hpp",
)


def git(checkout: Path, *arguments: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(checkout), *arguments])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("UPSTREAM_CHECKOUT", type=Path)
    parser.add_argument("--reversible", action="store_true",
                        help="append four pinned reversible literal-rule runs")
    arguments = parser.parse_args()
    checkout = arguments.UPSTREAM_CHECKOUT.resolve()
    if not (checkout / ".git").exists():
        raise ValueError("UPSTREAM_CHECKOUT must be a SetReplace Git checkout")
    git(checkout, "cat-file", "-e", f"{PIN}^{{commit}}")

    with tempfile.TemporaryDirectory(prefix="setreplace-core-") as temporary:
        temporary_root = Path(temporary)
        source_root = temporary_root / "libSetReplace"
        source_root.mkdir()
        for name in (*CORE, *HEADERS):
            (source_root / name).write_bytes(
                git(checkout, "show", f"{PIN}:libSetReplace/{name}")
            )
        executable = temporary_root / "run"
        command = [
            "g++", "-std=c++17", "-O2", "-pthread",
            "-I", str(source_root), str(HERE / "run.cpp"),
            *(str(source_root / source) for source in CORE),
            "-o", str(executable),
        ]
        subprocess.run(command, check=True)
        run_command = [str(executable)]
        if arguments.reversible:
            run_command.append("--reversible")
        result = subprocess.run(run_command, check=True,
                                capture_output=True, text=True)

    payload = json.loads(result.stdout)
    expected_runs = 4 if arguments.reversible else 8
    if payload.get("upstream") != PIN or len(payload.get("runs", [])) != expected_runs:
        raise ValueError("pinned core returned an unexpected result shape")
    print(json.dumps(payload, separators=(",", ":")))


if __name__ == "__main__":
    main()
