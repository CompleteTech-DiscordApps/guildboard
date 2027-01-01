#!/usr/bin/env python3
"""Run selected verification tests and fail on returned unittest test values."""

from __future__ import annotations

import argparse
import inspect
from pathlib import Path
import sys
import unittest


DEFAULT_SUITES = ("test_*.py",)


def _test_method_codes(method, expected_name: str) -> set[object]:
    """Find the test callable and functools-style decorated callables beneath it."""
    codes: set[object] = set()
    pending = [method]
    seen: set[int] = set()
    while pending:
        current = pending.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        function = getattr(current, "__func__", current)
        code = getattr(function, "__code__", None)
        if code is not None:
            codes.add(code)
        wrapped = getattr(function, "__wrapped__", None)
        if wrapped is not None:
            pending.append(wrapped)
        for cell in getattr(function, "__closure__", ()) or ():
            try:
                value = cell.cell_contents
            except ValueError:
                continue
            if callable(value) and getattr(value, "__name__", None) == expected_name:
                pending.append(value)
    return codes


class ReturnValueResult(unittest.TextTestResult):
    """Observe returns only while a selected TestCase method is executing."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.return_violations: list[tuple[unittest.case.TestCase, str]] = []
        self._patched: dict[unittest.case.TestCase, tuple[bool, object]] = {}

    def startTest(self, test):
        super().startTest(test)
        if not isinstance(test, unittest.TestCase):
            return

        had_instance_override = "_callTestMethod" in test.__dict__
        original = test._callTestMethod
        previous_override = test.__dict__.get("_callTestMethod")
        self._patched[test] = (had_instance_override, previous_override)

        def observe(method):
            target_codes = _test_method_codes(method, test._testMethodName)
            returned: list[object] = []
            previous_profile = sys.getprofile()

            def capture_callable(*args, **kwargs):
                value = method(*args, **kwargs)
                if value is not None:
                    returned.append(value)
                    if inspect.iscoroutine(value):
                        value.close()
                return None

            def profile(frame, event, argument):
                if event == "return" and frame.f_code in target_codes and argument is not None:
                    returned.append(argument)
                if previous_profile is not None:
                    previous_profile(frame, event, argument)

            sys.setprofile(profile)
            try:
                value = original(capture_callable)
            finally:
                sys.setprofile(previous_profile)
            if returned or value is not None:
                name = test.id()
                self.return_violations.append((test, name))
                if inspect.iscoroutine(value):
                    value.close()
                raise AssertionError(
                    f"{name} returned a non-None value from a test method or decorator"
                )
            return value

        test._callTestMethod = observe

    def stopTest(self, test):
        try:
            super().stopTest(test)
        finally:
            if isinstance(test, unittest.TestCase):
                had_override, previous_override = self._patched.pop(test, (False, None))
                if had_override:
                    test._callTestMethod = previous_override
                else:
                    test.__dict__.pop("_callTestMethod", None)


class ReturnValueRunner(unittest.TextTestRunner):
    resultclass = ReturnValueResult


def discover(root: Path, patterns: list[str]) -> unittest.TestSuite:
    start = root / "tests" / "verification"
    if not start.is_dir():
        raise ValueError("tests/verification directory is missing")
    suite = unittest.TestSuite()
    loader = unittest.TestLoader()
    for pattern in patterns:
        if not pattern or Path(pattern).name != pattern or not pattern.endswith(".py"):
            raise ValueError(f"invalid suite pattern: {pattern!r}")
        if not any(start.glob(pattern)):
            raise ValueError(f"{pattern}: matched no tests under tests/verification")
        suite.addTests(loader.discover(str(start), pattern=pattern))
    if suite.countTestCases() == 0:
        raise ValueError("selected discovery matched no tests")
    return suite


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--suite", action="append", dest="suites",
                        help="verification test filename pattern; repeat to select several")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        print(f"repository root is missing: {root}", file=sys.stderr)
        return 2
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    try:
        suite = discover(root, args.suites if args.suites is not None else list(DEFAULT_SUITES))
    except (OSError, ImportError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 2
    result = ReturnValueRunner(verbosity=2).run(suite)
    return 1 if not result.wasSuccessful() or result.return_violations else 0


if __name__ == "__main__":
    raise SystemExit(main())
