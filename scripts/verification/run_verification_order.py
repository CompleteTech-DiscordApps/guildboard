#!/usr/bin/env python3
"""Check selected T12 unittest modules in normal and reversed case order."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any


_MODULES = (
    "test_t12_receipt_references.py",
    "test_t12_load_statistics.py",
    "test_t12_offered_schedule.py",
)
_CHILD = r'''
import json
import sys
import unittest
from pathlib import Path

root = Path(sys.argv[1]).resolve()
suite_dir = Path(sys.argv[2]).resolve()
module_file = sys.argv[3]
reverse = sys.argv[4] == "reverse"
sys.path[:0] = [str(root), str(suite_dir)]
loader = unittest.defaultTestLoader
discovered = loader.discover(str(suite_dir), pattern=module_file, top_level_dir=str(suite_dir))

def flatten(suite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from flatten(item)
        else:
            yield item

cases = list(flatten(discovered))
expected = [case.id() for case in cases]
if reverse:
    cases.reverse()

class RecordingResult(unittest.TestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.executed = []
        self.outcomes = []

    def _record(self, test, outcome, detail=""):
        self.outcomes.append({"id": test.id(), "outcome": outcome, "detail": detail})

    def startTest(self, test):
        self.executed.append(test.id())
        super().startTest(test)

    def addSuccess(self, test):
        self._record(test, "pass")
        super().addSuccess(test)

    def addFailure(self, test, err):
        self._record(test, "failure", self._exc_info_to_string(err, test).splitlines()[-1])
        super().addFailure(test, err)

    def addError(self, test, err):
        self._record(test, "error", self._exc_info_to_string(err, test).splitlines()[-1])
        super().addError(test, err)

    def addSkip(self, test, reason):
        self._record(test, "skip", reason)
        super().addSkip(test, reason)

    def addSubTest(self, test, subtest, err):
        if err is None:
            self._record(subtest, "pass")
        else:
            outcome = "failure" if issubclass(err[0], test.failureException) else "error"
            self._record(subtest, outcome, self._exc_info_to_string(err, test).splitlines()[-1])
        super().addSubTest(test, subtest, err)

result = unittest.TextTestRunner(stream=sys.stderr, verbosity=0, resultclass=RecordingResult).run(
    unittest.TestSuite(cases)
)
print(json.dumps({
    "expected": expected,
    "executed": result.executed,
    "outcomes": sorted(result.outcomes, key=lambda item: (item["id"], item["outcome"], item["detail"])),
    "successful": result.wasSuccessful(),
}, sort_keys=True))
'''


class VerificationOrderError(RuntimeError):
    """The selected unittest module did not run consistently and completely."""


def _run_child(root: Path, suite_dir: Path, module_file: str, order: str, timeout: float) -> dict[str, Any]:
    try:
        completed = subprocess.run(
            [sys.executable, "-I", "-c", _CHILD, str(root), str(suite_dir), module_file, order],
            cwd=root,
            text=True,
            capture_output=True,
            check=False,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        raise VerificationOrderError(f"{module_file} {order}: child exceeded {timeout:g}s") from error
    if completed.returncode:
        raise VerificationOrderError(
            f"{module_file} {order}: child exited {completed.returncode}: {completed.stderr[-1000:]}"
        )
    try:
        result = json.loads(completed.stdout)
    except json.JSONDecodeError as error:
        raise VerificationOrderError(f"{module_file} {order}: child returned invalid result") from error
    if not isinstance(result, dict):
        raise VerificationOrderError(f"{module_file} {order}: child result is not an object")
    return result


def verify_module_order(
    root: Path,
    suite_dir: Path,
    module_file: str,
    *,
    timeout: float = 30.0,
) -> dict[str, Any]:
    """Run one discovered module twice in fresh interpreters and compare results."""
    if not module_file.endswith(".py") or Path(module_file).name != module_file:
        raise VerificationOrderError(f"invalid module filename: {module_file!r}")
    root = root.resolve()
    suite_dir = suite_dir.resolve()
    try:
        suite_dir.relative_to(root)
    except ValueError as error:
        raise VerificationOrderError("suite directory must be inside repository root") from error
    if not (suite_dir / module_file).is_file():
        raise VerificationOrderError(f"missing selected module: {module_file}")

    normal = _run_child(root, suite_dir, module_file, "normal", timeout)
    reverse = _run_child(root, suite_dir, module_file, "reverse", timeout)
    expected = normal.get("expected")
    if not isinstance(expected, list) or not expected:
        raise VerificationOrderError(f"{module_file}: discovery found no tests")
    for label, result in (("normal", normal), ("reverse", reverse)):
        if result.get("expected") != expected:
            raise VerificationOrderError(f"{module_file}: discovered identities differ in {label} run")
        ordered_expected = expected if label == "normal" else list(reversed(expected))
        if result.get("executed") != ordered_expected:
            raise VerificationOrderError(f"{module_file}: {label} run was partial or executed unexpected cases")
        if result.get("successful") is not True:
            raise VerificationOrderError(f"{module_file}: {label} run contains a failure or error")
    if normal.get("outcomes") != reverse.get("outcomes"):
        raise VerificationOrderError(f"{module_file}: outcomes or skips diverged by case order")
    return {"module": module_file, "cases": len(expected), "outcomes": normal["outcomes"]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--timeout", type=float, default=30.0)
    args = parser.parse_args(argv)
    root = args.root.resolve()
    suite_dir = root / "tests" / "verification"
    results = []
    try:
        for module_file in _MODULES:
            results.append(verify_module_order(root, suite_dir, module_file, timeout=args.timeout))
    except VerificationOrderError as error:
        print(f"verification order check failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps({"modules": results, "total_cases": sum(item["cases"] for item in results)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
