#!/usr/bin/env python3
"""Run offline snapshot recovery fixtures with Python 3.12.

Local replay: python3.12 -I -B scripts/verification/run_snapshot_observers_ci.py
"""

import argparse
from pathlib import Path
import re
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
REQUIRED = {
    "test_t12_snapshot_preflight.py",
    "test_t12_snapshot_interruptions.py",
    "test_t12_reducer_domain.py",
    "test_t12_snapshot_observations.py",
    "test_t5_tail_budget.py",
}
FAMILIES = re.compile(
    r"test_(?:t12_snapshot_[a-z0-9]+|t12_reducer_domain|t5_tail_budget)(?:_[a-z0-9]+)*\.py"
)
ENGINE_TAGS = {"engine", "engines", "database", "db", "sql", "mysql", "mariadb", "integration"}

# Isolated Python omits the checkout. Import only the specified module, without
# walking packages that may initialize unrelated engine tests during discovery.
RUN_MODULE = """
from pathlib import Path
import sys
import unittest

# Skipped methods count in testsRun, but skipped class fixtures and subtests
# can add skips without incrementing it. Track actual successes directly.
class SnapshotResult(unittest.TextTestResult):
    passed = False

    def addSuccess(self, test):
        self.passed = True
        super().addSuccess(test)

    def addSubTest(self, test, subtest, err):
        if err is None:
            self.passed = True
        super().addSubTest(test, subtest, err)

marker = Path(sys.argv.pop())
sys.path[:0] = ['tests/verification', '.']
runner = unittest.TextTestRunner(verbosity=2, resultclass=SnapshotResult)
result = unittest.main(module=None, testRunner=runner, exit=False).result
if not result.wasSuccessful():
    raise SystemExit(1)
if result.testsRun == 0 or not (result.passed or result.expectedFailures):
    print("No snapshot tests completed", file=sys.stderr)
    raise SystemExit(5)
marker.touch()
"""


def select_suites(root: Path) -> list[str]:
    directory = root / "tests/verification"
    selected = sorted(
        path.name for path in directory.glob("test_*.py")
        if FAMILIES.fullmatch(path.name)
        and ENGINE_TAGS.isdisjoint(path.stem.split("_"))
        and not path.is_symlink() and path.is_file()
    )
    if not selected:
        raise ValueError("no snapshot observer suites found under tests/verification")
    missing = REQUIRED.difference(selected)
    if missing:
        raise ValueError("missing required snapshot suites: " + ", ".join(sorted(missing)))
    return selected


def run_suite(root: Path, name: str) -> int:
    # A module can exit with status zero during import, before unittest returns.
    with tempfile.TemporaryDirectory() as directory:
        marker = Path(directory) / "passed"
        command = [sys.executable, "-I", "-B", "-c", RUN_MODULE, Path(name).stem, str(marker)]
        result = subprocess.run(command, cwd=root, timeout=30, check=False)
        if result.returncode:
            return result.returncode
        if not marker.is_file():
            print(f"{name} exited without a test result", file=sys.stderr)
            return 1
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="repository checkout")
    root = parser.parse_args(argv).root.resolve()
    try:
        suites = select_suites(root)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2

    for name in suites:
        print(f"Running {name}", file=sys.stderr, flush=True)
        try:
            status = run_suite(root, name)
        except subprocess.TimeoutExpired:
            print(f"{name} exceeded 30 seconds", file=sys.stderr)
            return 124
        except OSError as error:
            print(f"Cannot run {name}: {error}", file=sys.stderr)
            return 1
        if status:
            return status
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
