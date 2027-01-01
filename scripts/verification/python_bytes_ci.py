#!/usr/bin/env python3
"""Run focused offline verification suites with bytes warnings as errors (-bb)."""

import argparse
from pathlib import Path
import subprocess
import sys


DEFAULT_SUITES = (
    "test_t12_delivery_fixture.py",
    "test_t12_snapshot_pages.py",
    "test_t12_receipt_references.py",
    "test_t12_receipt_size.py",
)

# Reserve stdout for a completion marker. A child that exits early with
# status zero must not pass, even if the suite printed unittest-like output.
CHILD = """
from contextlib import redirect_stdout
from pathlib import Path
import sys
import unittest

class SuiteResult(unittest.TextTestResult):
    # unittest includes skipped tests in testsRun.
    has_pass = False

    def addSuccess(self, test):
        self.has_pass = True
        super().addSuccess(test)

sys.path.insert(0, str(Path.cwd()))
with redirect_stdout(sys.stderr):
    suite = unittest.defaultTestLoader.discover("tests/verification", pattern=sys.argv[1])
    result = unittest.TextTestRunner(verbosity=2, resultclass=SuiteResult).run(suite)
if not result.wasSuccessful():
    raise SystemExit(1)
if result.has_pass:
    print("passed")
"""


def run_suite(root: Path, name: str) -> int:
    print(f"Running {name} with -bb", flush=True)
    try:
        child = subprocess.run(
            [sys.executable, "-I", "-B", "-bb", "-c", CHILD, name],
            cwd=root, stdout=subprocess.PIPE, text=True, timeout=60,
        )
    except subprocess.TimeoutExpired as error:
        print(f"{name}: exceeded {error.timeout}s timeout", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"{name}: could not start test run: {error}", file=sys.stderr)
        return 1
    if child.returncode:
        print(f"{name}: child exited with status {child.returncode}", file=sys.stderr)
        return child.returncode
    if child.stdout != "passed\n":
        print(f"{name}: no tests passed or child did not report a result", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--suite", action="append", dest="suites",
                        help="filename under tests/verification (repeatable)")
    args = parser.parse_args()
    root = args.root.resolve()
    suites = args.suites or DEFAULT_SUITES
    for name in suites:
        if not name.endswith(".py") or not name[:-3].isidentifier():
            parser.error(f"invalid suite filename: {name!r}")
        if not (root / "tests/verification" / name).is_file():
            parser.error(f"missing suite: {name}")
    for name in suites:
        status = run_suite(root, name)
        if status:
            return status
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
