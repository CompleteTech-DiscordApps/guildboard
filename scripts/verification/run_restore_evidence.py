#!/usr/bin/env python3
"""Run the seven offline T11 restore suites. Fixture results cannot prove recoverability."""

import argparse
from collections import Counter
from contextlib import ExitStack
from dataclasses import asdict, dataclass
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
import unittest


HERE = Path(__file__).resolve()
SUITES = (
    "test_t11_recovery_drill.py",
    "test_t11_restore_observations.py",
    "test_t11_restore_loss_time.py",
    "test_t11_restore_elapsed.py",
    "test_t11_restore_capacity.py",
    "test_t11_restore_readback.py",
    "test_t11_restore_repeatability.py",
)
MAX_SECONDS = 30
POLL_SECONDS = 0.05
REAP_SECONDS = 1
CANCEL_SIGNALS = (signal.SIGINT, signal.SIGTERM)
if os.name == "posix":
    CANCEL_SIGNALS += (signal.SIGHUP, signal.SIGQUIT)


@dataclass(frozen=True)
class Result:
    status: str
    tests: int | None = 0
    discovered: int = 0
    successes: int = 0
    failures: int = 0
    errors: int = 0
    skipped: int = 0
    expected_failures: int = 0
    unexpected_successes: int = 0

    def counts(self) -> str:
        if self.tests is None:
            return "tests=unknown"
        return " ".join(f"{key}={value}" for key, value in asdict(self).items()
                        if key != "status")


def iter_cases(suite):
    for item in suite:
        if isinstance(item, unittest.BaseTestSuite):
            yield from iter_cases(item)
        else:
            yield item


class CountingResult(unittest.TestResult):
    def __init__(self, cases):
        super().__init__()
        # Each discovered ID can start once, and only its original instance qualifies.
        self._pending = {case.id(): case for case in cases}
        self._current = None
        self._matched = 0
        self.successes = 0

    def startTest(self, test):
        super().startTest(test)
        expected = self._pending.pop(test.id(), None)
        self._current = test if expected is test else None

    def stopTest(self, test):
        self._current = None
        super().stopTest(test)

    def addSuccess(self, test):
        super().addSuccess(test)
        self.successes += 1
        if self._current is not None and test is self._current:
            self._matched += 1
            self._current = None

    def complete(self, discovered):
        return not self.shouldStop and self.testsRun == self.successes == self._matched == discovered


def measure(name: str) -> Result:
    """Load exactly one file, without walking or importing neighboring suites."""
    root = Path.cwd()
    sys.path.insert(0, str(root))
    path = root / "tests/verification" / name
    try:
        spec = importlib.util.spec_from_file_location(path.stem, path)
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        loader = unittest.TestLoader()
        suite = loader.loadTestsFromModule(module)
        if loader.errors:
            return Result("LOAD_ERROR")
        cases = list(iter_cases(suite))
        discovered = len(cases)
        if discovered != suite.countTestCases():
            return Result("LOAD_ERROR")
        result = CountingResult(cases)
    except unittest.SkipTest:
        return Result("SKIPPED", skipped=1)
    except Exception:
        return Result("LOAD_ERROR")
    if not discovered:
        return Result("EMPTY")

    suite.run(result)
    if not result.wasSuccessful():
        status = "FAIL"
    elif result.skipped:
        status = "SKIPPED"
    elif result.expectedFailures:
        status = "EXPECTED_FAILURE"
    elif not result.complete(discovered):
        status = "INTERRUPTED"
    else:
        status = "PASS"
    return Result(
        status, tests=result.testsRun, discovered=discovered, successes=result.successes,
        failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
        expected_failures=len(result.expectedFailures),
        unexpected_successes=len(result.unexpectedSuccesses),
    )


# Reserve the result pipe before importing any fixtures. Ordinary stdout and
# stderr go to the null device, even for an abrupt exit or a noisy suite.
_CHILD = """
import json, os, sys
from dataclasses import asdict
report = os.dup(1)
os.dup2(2, 1)
sys.path.insert(0, sys.argv[1])
from run_restore_evidence import measure
os.write(report, json.dumps(asdict(measure(sys.argv[2]))).encode())
"""


class Cancellation:
    requested = False

    def request(self, signum, frame):
        # Never raise between creating a worker and storing its handle, or during reap.
        self.requested = True


def wait_for_report(child: subprocess.Popen, timeout: float, cancellation: Cancellation) -> bytes | None:
    """Use short waits so cancellation is observed without resetting the suite deadline."""
    deadline = time.monotonic() + timeout
    while not cancellation.requested:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            output, _ = child.communicate(timeout=min(remaining, POLL_SECONDS))
            return output
        except subprocess.TimeoutExpired:
            continue
    return None


def run_suite(root: Path, name: str, timeout: float, cancellation: Cancellation) -> Result:
    path = root / "tests/verification" / name
    try:
        if not path.is_file() or path.resolve() != path:
            return Result("MISSING")
        if cancellation.requested:
            return Result("INTERRUPTED", tests=None)
        child = subprocess.Popen(
            [sys.executable, "-I", "-B", "-c", _CHILD, str(HERE.parent), name],
            cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
    except OSError:
        return Result("UNAVAILABLE", tests=None)
    # Popen's context manager can wait indefinitely on exit. Bound cleanup
    # explicitly, including for a fixture that ignores termination signals.
    with child.stdout:
        try:
            output = wait_for_report(child, timeout, cancellation)
        except OSError:
            return Result("UNAVAILABLE", tests=None)
        finally:
            if child.returncode is None:
                child.kill()
                child.wait(timeout=REAP_SECONDS)
    if cancellation.requested:
        return Result("INTERRUPTED", tests=None)
    if output is None:
        return Result("TIMEOUT", tests=None)
    if child.returncode:
        return Result("INTERRUPTED", tests=None)
    try:
        return Result(**json.loads(output))
    except (ValueError, TypeError):
        # A zero process exit alone does not establish test completion.
        return Result("INTERRUPTED", tests=None)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=HERE.parents[2], help="repository root")
    parser.add_argument("--timeout", type=float, default=MAX_SECONDS,
                        help=f"seconds per suite (maximum {MAX_SECONDS})")
    args = parser.parse_args(argv)
    if not 0 < args.timeout <= MAX_SECONDS:
        parser.error(f"--timeout must be positive and at most {MAX_SECONDS} seconds")

    root = args.root.resolve()
    print("T11 offline fixtures only. Recoverability remains unproven.")
    counts = Counter()
    cancellation = Cancellation()
    with ExitStack() as handlers:
        for sig in CANCEL_SIGNALS:
            previous = signal.signal(sig, cancellation.request)
            handlers.callback(signal.signal, sig, previous)
        for name in SUITES:
            if cancellation.requested:
                break
            try:
                result = run_suite(root, name, args.timeout, cancellation)
            except (OSError, subprocess.TimeoutExpired):
                # Do not start another worker if cleanup could not be confirmed.
                result = Result("CLEANUP_ERROR", tests=None)
            counts[result.status] += 1
            print(result.status, name, result.counts(), flush=True)
            if result.status == "CLEANUP_ERROR":
                break

    passed, failed = counts["PASS"], counts["FAIL"]
    incomplete = len(SUITES) - passed - failed
    print(f"suites={len(SUITES)} passed={passed} failed={failed} incomplete={incomplete}")
    return 0 if SUITES and passed == len(SUITES) and not cancellation.requested else 1


if __name__ == "__main__":
    raise SystemExit(main())
