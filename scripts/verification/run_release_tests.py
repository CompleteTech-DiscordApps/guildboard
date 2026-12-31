#!/usr/bin/env python3
"""Discover and run the complete local Python release test suite."""

from collections import Counter
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from functools import partial
import os
from pathlib import Path
import sys
import unittest


REQUIRED_SUITES = ("test_stage_candidate.py", "test_compare_versions.py")


@contextmanager
def quiet_fixtures():
    """Discard fixture output without buffering it or muting the runner's stream."""
    with open(os.devnull, "w", encoding="utf-8") as sink:
        with redirect_stdout(sink), redirect_stderr(sink):
            yield


def test_ids(suite):
    """Snapshot the leaves before unittest consumes the nested suites."""
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from test_ids(item)
        else:
            yield item.id()


class ReleaseResult(unittest.TextTestResult):
    def __init__(self, *args, inventory, required, **kwargs):
        super().__init__(*args, **kwargs)
        self.inventory = inventory
        self.required = required
        self.started = Counter()
        self.terminal = Counter()
        self.passed = 0
        self.skipped_ids = set()
        self.subtest_outcomes = set()
        self.complete = True

    def getDescription(self, test):
        # Subtest descriptions include the repr of arbitrary fixture parameters.
        return super().getDescription(getattr(test, "test_case", test))

    def startTest(self, test):
        self.started[test.id()] += 1
        super().startTest(test)

    def addSuccess(self, test):
        self.terminal[test.id()] += 1
        self.passed += 1
        super().addSuccess(test)

    def addExpectedFailure(self, test, err):
        self.terminal[test.id()] += 1
        super().addExpectedFailure(test, err)

    def addUnexpectedSuccess(self, test):
        self.terminal[test.id()] += 1
        super().addUnexpectedSuccess(test)

    def addFailure(self, test, err):
        self.terminal[test.id()] += 1
        super().addFailure(test, err)

    def addError(self, test, err):
        # Class and module fixtures can error without starting any test.
        if test.id() in self.started:
            self.terminal[test.id()] += 1
        super().addError(test, err)

    def addSkip(self, test, reason):
        parent = getattr(test, "test_case", test)
        test_id = parent.id()
        self.skipped_ids.add(test_id)
        if test_id not in self.started:
            self.reject("release fixture skip without a matching start")
        elif parent is not test:
            self.subtest_outcomes.add(test_id)
        else:
            self.terminal[test_id] += 1
        super().addSkip(test, reason)

    def addSubTest(self, test, subtest, err):
        if err is not None:
            self.subtest_outcomes.add(test.id())
        super().addSubTest(test, subtest, err)

    def reject(self, message):
        self.complete = False
        self.stream.writeln(message)

    def stopTestRun(self):
        super().stopTestRun()
        # A failed or skipped subtest suppresses the parent's addSuccess.
        # Several subtest events still finish only one discovered test.
        for test_id in self.subtest_outcomes:
            self.terminal.setdefault(test_id, 1)

        for name, observed in (("starts", self.started), ("terminal outcomes", self.terminal)):
            if observed != self.inventory:
                self.reject(
                    f"Release execution mismatch: missing {name}={(self.inventory - observed).total()} "
                    f"duplicate {name}={observed.total() - len(observed)} "
                    f"unexpected {name}={len(observed.keys() - self.inventory.keys())}"
                )
        for pattern, ids in self.required.items():
            # load_tests can add cases specifically for the combined pattern.
            prefix = Path(pattern).stem + "."
            skipped = {key for key in self.skipped_ids if key in ids or key.startswith(prefix)}
            if skipped:
                self.reject(f"required suite {pattern} skipped {len(skipped)} test(s)")
        if self.skipped and super().wasSuccessful() and self.started.keys() <= self.skipped_ids:
            self.reject("all release tests skipped")

    def wasSuccessful(self):
        return self.complete and super().wasSuccessful()

    def print_summary(self):
        reasons = Counter(reason for _, reason in self.skipped)
        counts = ",".join(str(n) for n in sorted(reasons.values(), reverse=True))
        print(
            f"Execution: started={self.started.total()} terminal={self.terminal.total()} "
            f"passed={self.passed} failures={len(self.failures)} errors={len(self.errors)} "
            f"skipped={len(self.skipped)} skip_reason_counts={counts or '0'} "
            f"expected_failures={len(self.expectedFailures)} "
            f"unexpected_successes={len(self.unexpectedSuccesses)}"
        )


def discover(root: Path, pattern: str):
    release_dir = root / "tests" / "release"
    if not release_dir.is_dir():
        print(f"Release test directory is missing: {release_dir}", file=sys.stderr)
        return None, Counter()

    loader = unittest.TestLoader()
    try:
        with quiet_fixtures():
            suite = loader.discover(
                str(release_dir), pattern=pattern, top_level_dir=str(release_dir)
            )
            inventory = Counter(test_ids(suite))
    except (ImportError, OSError, TypeError, ValueError) as error:
        print(f"Discovery failed for {pattern}: {error}", file=sys.stderr)
        return None, Counter()
    if loader.errors:
        for error in loader.errors:
            print(f"Discovery failed for {pattern}: {error}", file=sys.stderr)
        return None, Counter()
    return suite, inventory


def main() -> int:
    root = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(root))
    required = {}
    required_ids = Counter()
    for pattern in REQUIRED_SUITES:
        suite, ids = discover(root, pattern)
        count = ids.total()
        print(f"{pattern}: {count} test(s)")
        if suite is None:
            return 1
        if count == 0:
            print(f"required suite {pattern} discovered no tests", file=sys.stderr)
            return 1
        required[pattern] = ids
        required_ids.update(ids)

    suite, inventory = discover(root, "test*.py")
    if suite is None:
        return 1
    count = inventory.total()
    print(f"Discovered {count} release tests")
    if count == 0:
        print("release suite discovered no tests", file=sys.stderr)
        return 1

    if count != len(inventory) or required_ids.total() != len(required_ids):
        print("duplicate release test IDs discovered", file=sys.stderr)
        return 1
    if required_ids - inventory:
        print("release discovery missing required test IDs", file=sys.stderr)
        return 1

    result_class = partial(ReleaseResult, inventory=inventory, required=required)
    runner = unittest.TextTestRunner(resultclass=result_class, descriptions=False, verbosity=0)
    with quiet_fixtures():
        result = runner.run(suite)
    result.print_summary()
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
