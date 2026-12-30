#!/usr/bin/env python3
"""Run architecture-control tests from a private copy of this candidate tree."""

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


def main():
    root = Path(__file__).resolve().parents[2]
    suite = root / "tests" / "architecture-controls"
    if not suite.is_dir() or suite.is_symlink():
        print("candidate architecture-control test directory is missing", file=sys.stderr)
        return 1

    tmp_value = os.environ.get("TMPDIR")
    if not tmp_value:
        print("TMPDIR must name a private directory outside the checkout", file=sys.stderr)
        return 1
    tmp_parent = Path(tmp_value).resolve()
    if not tmp_parent.is_dir() or tmp_parent == root or root in tmp_parent.parents:
        print("TMPDIR must name a private directory outside the checkout", file=sys.stderr)
        return 1

    try:
        with tempfile.TemporaryDirectory(prefix="guildboard-controls-", dir=tmp_parent) as scratch:
            candidate = Path(scratch) / "candidate"
            shutil.copytree(root, candidate, ignore=shutil.ignore_patterns(".git", "node_modules"))
            result = subprocess.run(
                [sys.executable, "-I", "-m", "unittest", "discover",
                 "-s", "tests/architecture-controls", "-p", "test_*.py", "-v"],
                cwd=candidate,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                capture_output=True,
                text=True,
                check=False,
            )
            output = result.stdout + result.stderr
            match = re.search(r"(?m)^Ran (\d+) tests? in ", output)
            count = int(match.group(1)) if match else 0
            print(f"Discovered {count} architecture-control tests from candidate tree")
            print(output, end="")
            if result.returncode != 0:
                return 1
            if count == 0:
                print("candidate architecture-control suite contains no tests", file=sys.stderr)
                return 1
            return 0
    except (OSError, ImportError, RuntimeError, ValueError) as error:
        print(f"candidate architecture-control test discovery failed: {type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
