#!/usr/bin/env python3
"""Run the offline T12 matrix audit and its focused accounting suites."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SELECTIONS = ("audit", "accounting", "shards", "roster")
COMMANDS = {
    "audit": ("scripts/verification/t12_regression_matrix.py",),
    "accounting": ("-m", "unittest", "discover", "-s", "tests/verification",
                   "-p", "test_t12_case_accounting.py", "-v"),
    "shards": ("-m", "unittest", "discover", "-s", "tests/verification",
               "-p", "test_t12_case_shards.py", "-v"),
    "roster": ("-m", "unittest", "discover", "-s", "tests/verification",
               "-p", "test_t12_manual_observations.py", "-v"),
}


def run_selected(selected: list[str], *, python: str = sys.executable,
                 root: Path = ROOT, timeout: float = 60.0) -> int:
    """Run selected checks in order and return the first child exit status."""
    for name in selected:
        if name not in COMMANDS:
            raise ValueError(f"unknown check selection: {name}")
        command = [python, "-B", *COMMANDS[name]]
        try:
            completed = subprocess.run(command, cwd=root, check=False, timeout=timeout)
        except subprocess.TimeoutExpired:
            print(f"{name} exceeded {timeout:g}s", file=sys.stderr)
            return 124
        if completed.returncode:
            return completed.returncode
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--python", default=sys.executable,
                        help="Python interpreter (use python3.12 for local replay)")
    parser.add_argument("--timeout", type=float, default=60.0)
    parser.add_argument("--select", nargs="*", choices=SELECTIONS, default=None,
                        help="checks to run; omission selects all, an empty list selects none")
    args = parser.parse_args(argv)
    selected = list(SELECTIONS if args.select is None else args.select)
    if not selected:
        print("No matrix input checks selected.")
        return 0
    return run_selected(selected, python=args.python, timeout=args.timeout)


if __name__ == "__main__":
    raise SystemExit(main())
