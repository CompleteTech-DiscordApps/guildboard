#!/usr/bin/env python3
"""Run selected hyphenated research unittest files in isolated processes."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path


_RESULT_PREFIX = "STANDALONE_RESEARCH_RESULT "
_CHILD = r"""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

root = Path(sys.argv[1]).resolve()
test_file = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location("standalone_research_suite", test_file)
if spec is None or spec.loader is None:
    raise SystemExit("could not load test file")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
suite = unittest.defaultTestLoader.loadTestsFromModule(module)
result = unittest.TextTestRunner(verbosity=2).run(suite)
print("STANDALONE_RESEARCH_RESULT " + json.dumps({
    "tests": result.testsRun,
    "successful": result.wasSuccessful(),
}, sort_keys=True), flush=True)
raise SystemExit(0 if result.testsRun > 0 and result.wasSuccessful() else 1)
"""


def _result_count(output: str) -> tuple[int | None, bool | None]:
    for line in reversed(output.splitlines()):
        if line.startswith(_RESULT_PREFIX):
            try:
                result = json.loads(line[len(_RESULT_PREFIX):])
                count = result.get("tests")
                successful = result.get("successful")
                if type(count) is int and type(successful) is bool:
                    return count, successful
            except (json.JSONDecodeError, AttributeError):
                pass
    return None, None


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
        metavar="FILE",
        help="hyphenated unittest file relative to --root; may be repeated",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=60.0,
        help="maximum seconds per suite (default: 60)",
    )
    args = parser.parse_args(argv)
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("--timeout must be a finite number greater than zero")

    root = args.root.resolve()
    if not root.is_dir():
        parser.error(f"repository root is not a directory: {root}")

    suites: list[tuple[str, Path]] = []
    for value in args.suite:
        candidate = (root / value).resolve()
        try:
            candidate.relative_to(root)
        except ValueError:
            print(f"error: suite must be inside repository root: {value}", file=sys.stderr)
            return 2
        if not candidate.is_file():
            print(f"error: suite file is missing: {value}", file=sys.stderr)
            return 2
        suites.append((value, candidate))

    failed = False
    for label, test_file in suites:
        print(f"\n== {label} ==", flush=True)
        try:
            completed = subprocess.run(
                [sys.executable, "-I", "-c", _CHILD, str(root), str(test_file)],
                cwd=root,
                check=False,
                capture_output=True,
                text=True,
                timeout=args.timeout,
            )
        except subprocess.TimeoutExpired as exc:
            output = exc.stdout or ""
            error = exc.stderr or ""
            if isinstance(output, bytes):
                output = output.decode(errors="replace")
            if isinstance(error, bytes):
                error = error.decode(errors="replace")
            if output:
                print(output, end="" if output.endswith("\n") else "\n")
            if error:
                print(error, file=sys.stderr, end="" if error.endswith("\n") else "\n")
            print(f"FAIL {label}: timed out after {args.timeout:g}s (test count unavailable)")
            failed = True
            continue

        if completed.stdout:
            print(completed.stdout, end="" if completed.stdout.endswith("\n") else "\n")
        if completed.stderr:
            print(completed.stderr, file=sys.stderr, end="" if completed.stderr.endswith("\n") else "\n")

        count, successful = _result_count(completed.stdout)
        if count is None:
            print(f"FAIL {label}: child exited {completed.returncode}; result count unavailable")
            failed = True
        elif count == 0:
            print(f"FAIL {label}: 0 tests discovered")
            failed = True
        elif completed.returncode != 0 or successful is not True:
            print(f"FAIL {label}: {count} tests, exit {completed.returncode}")
            failed = True
        else:
            print(f"PASS {label}: {count} tests")

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
