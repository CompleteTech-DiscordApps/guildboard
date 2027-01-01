#!/usr/bin/env python3
"""Run the seven offline T11 restore suites. Fixture results cannot prove recoverability."""

import argparse
from collections import Counter
from dataclasses import asdict, dataclass
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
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


class CountingResult(unittest.TestResult):
    # testsRun counts starts, including skips and tests without a final outcome.
    successes = 0

    def addSuccess(self, test):
        super().addSuccess(test)
        self.successes += 1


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
        discovered = suite.countTestCases()
    except unittest.SkipTest:
        return Result("SKIPPED", skipped=1)
    except Exception:
        return Result("LOAD_ERROR")
    if not discovered:
        return Result("EMPTY")

    result = CountingResult()
    suite.run(result)
    if not result.wasSuccessful():
        status = "FAIL"
    elif result.skipped:
        status = "SKIPPED"
    elif result.expectedFailures:
        status = "EXPECTED_FAILURE"
    elif result.shouldStop or result.testsRun != discovered or result.successes != discovered:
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


def run_suite(root: Path, name: str, timeout: float) -> Result:
    path = root / "tests/verification" / name
    try:
        if not path.is_file() or path.resolve() != path:
            return Result("MISSING")
        child = subprocess.run(
            [sys.executable, "-I", "-B", "-c", _CHILD, str(HERE.parent), name],
            cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired:
        return Result("TIMEOUT", tests=None)
    except OSError:
        return Result("UNAVAILABLE", tests=None)
    if child.returncode:
        return Result("INTERRUPTED", tests=None)
    try:
        return Result(**json.loads(child.stdout))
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
    for name in SUITES:
        result = run_suite(root, name, args.timeout)
        counts[result.status] += 1
        print(result.status, name, result.counts(), flush=True)

    passed, failed = counts["PASS"], counts["FAIL"]
    incomplete = len(SUITES) - passed - failed
    print(f"suites={len(SUITES)} passed={passed} failed={failed} incomplete={incomplete}")
    return 0 if SUITES and passed == len(SUITES) else 1


if __name__ == "__main__":
    raise SystemExit(main())
