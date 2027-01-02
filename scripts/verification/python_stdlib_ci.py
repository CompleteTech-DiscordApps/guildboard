#!/usr/bin/env python3
"""Run focused T12 unit suites in an isolated stdlib-only interpreter."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys


DEFAULT_SUITES = (
    "test_t12_case_accounting.py",
    "test_t12_offered_schedule.py",
    "test_t12_receipt_references.py",
)
TEST_COUNT = re.compile(r"Ran ([0-9]+) tests?(?:\s|$)", re.MULTILINE)


def child_environment() -> dict[str, str]:
    """Keep ordinary process settings while removing Python startup overrides."""
    return {key: value for key, value in os.environ.items()
            if not key.upper().startswith("PYTHON")}


def run_suite(root: Path, pattern: str, timeout: float) -> int:
    if not pattern or Path(pattern).name != pattern or not pattern.endswith(".py"):
        print(f"{pattern}: invalid suite pattern", file=sys.stderr)
        return 2
    suite_dir = root / "tests" / "verification"
    try:
        matches = list(suite_dir.glob(pattern))
    except OSError as error:
        print(f"{pattern}: could not inspect test directory: {error}", file=sys.stderr)
        return 2
    if not matches:
        print(f"{pattern}: matched no tests under tests/verification", file=sys.stderr)
        return 2

    child_code = """
import sys, unittest

class ExecutionResult(unittest.TextTestResult):
    def startTest(self, test):
        super().startTest(test)
        self.current_test = test
        self.current_skipped = False
        self.passed_subtest = False

    def addSkip(self, test, reason):
        if getattr(test, 'test_case', test) is getattr(self, 'current_test', None):
            self.current_skipped = True
        super().addSkip(test, reason)

    def addSubTest(self, test, subtest, outcome):
        if outcome is None:
            self.passed_subtest = True
        super().addSubTest(test, subtest, outcome)

    def stopTest(self, test):
        if not self.current_skipped or self.passed_subtest:
            self.executed = True
        self.current_test = None
        super().stopTest(test)

root, suite_dir, pattern = sys.argv[1:4]
sys.path.insert(0, root)
suite = unittest.TestLoader().discover(suite_dir, pattern=pattern)
runner = unittest.TextTestRunner(verbosity=2, resultclass=ExecutionResult)
result = runner.run(suite)
raise SystemExit(1 if not result.wasSuccessful() else
                 3 if result.testsRun and not getattr(result, 'executed', False) else 0)
"""
    command = [sys.executable, "-I", "-S", "-B", "-c", child_code,
               str(root), str(suite_dir), pattern]
    print(f"Running {pattern} with isolated interpreter", flush=True)
    try:
        result = subprocess.run(
            command, cwd=root, env=child_environment(), capture_output=True,
            text=True, encoding="utf-8", errors="replace", timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout or ""
        stderr = error.stderr or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode("utf-8", "replace")
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", "replace")
        if stdout:
            print(stdout, end="" if stdout.endswith("\n") else "\n")
        if stderr:
            print(stderr, end="" if stderr.endswith("\n") else "\n", file=sys.stderr)
        print(f"{pattern}: timed out after {timeout:g} seconds", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"{pattern}: could not start test runner: {error}", file=sys.stderr)
        return 1

    if result.stdout:
        print(result.stdout, end="" if result.stdout.endswith("\n") else "\n")
    if result.stderr:
        print(result.stderr, end="" if result.stderr.endswith("\n") else "\n", file=sys.stderr)
    match = TEST_COUNT.search(result.stderr + "\n" + result.stdout)
    if result.returncode == 3:
        print(f"{pattern}: discovery ran no executed tests", file=sys.stderr)
        return 1
    if result.returncode:
        print(f"{pattern}: test process exited with status {result.returncode}", file=sys.stderr)
        return result.returncode
    if match is None or int(match.group(1)) == 0:
        print(f"{pattern}: discovery ran no tests", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--suite", action="append", dest="suites",
                        help="test filename pattern (may be repeated)")
    parser.add_argument("--timeout", type=float, default=60,
                        help="maximum seconds per suite (default: 60)")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        print(f"repository root is missing: {root}", file=sys.stderr)
        return 2
    if args.timeout <= 0:
        print("timeout must be positive", file=sys.stderr)
        return 2
    suites = args.suites if args.suites is not None else list(DEFAULT_SUITES)
    if not suites:
        print("no test suites requested", file=sys.stderr)
        return 2
    for pattern in suites:
        code = run_suite(root, pattern, args.timeout)
        if code:
            return code
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
