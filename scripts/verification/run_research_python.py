#!/usr/bin/env python3
"""Run research fixture unittest suites one directory at a time."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path


_CHILD = r"""
import sys
import unittest
from pathlib import Path

root = Path(sys.argv[1]).resolve()
suite = Path(sys.argv[2]).resolve()
sys.path[:0] = [str(suite), str(root)]
tests = unittest.defaultTestLoader.discover(
    start_dir=str(suite), top_level_dir=str(suite)
)
result = unittest.TextTestRunner(verbosity=2).run(tests)
if result.testsRun == 0:
    print(f"error: no tests discovered in {suite}", file=sys.stderr)
    raise SystemExit(2)
raise SystemExit(0 if result.wasSuccessful() else 1)
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[2],
        help="repository root (defaults to this script's repository)",
    )
    parser.add_argument(
        "--suite",
        action="append",
        required=True,
        metavar="DIRECTORY",
        help="suite directory relative to --root; may be repeated",
    )
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        parser.error(f"repository root is not a directory: {root}")

    suites: list[Path] = []
    for value in args.suite:
        candidate = (root / value).resolve()
        try:
            candidate.relative_to(root)
        except ValueError:
            print(f"error: suite must be inside repository root: {value}", file=sys.stderr)
            return 2
        if not candidate.is_dir():
            print(f"error: suite directory is missing: {value}", file=sys.stderr)
            return 2
        suites.append(candidate)

    status = 0
    for suite in suites:
        print(f"\n== {suite.relative_to(root)} ==", flush=True)
        completed = subprocess.run(
            [sys.executable, "-I", "-c", _CHILD, str(root), str(suite)],
            cwd=root,
            check=False,
        )
        if completed.returncode:
            status = completed.returncode
    return status


if __name__ == "__main__":
    raise SystemExit(main())
