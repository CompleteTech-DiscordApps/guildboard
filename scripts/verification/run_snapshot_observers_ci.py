#!/usr/bin/env python3
"""Run offline snapshot recovery fixtures with Python 3.12.

Local replay: python3.12 -I -B scripts/verification/run_snapshot_observers_ci.py
"""

import argparse
from pathlib import Path
import re
import subprocess
import sys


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
import sys
import unittest
sys.path[:0] = ['tests/verification', '.']
unittest.main(module=None, verbosity=2)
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="repository checkout")
    root = parser.parse_args(argv).root.resolve()
    try:
        suites = select_suites(root)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 2

    # One invocation per module also makes a file with zero tests fail on 3.12.
    for name in suites:
        print(f"Running {name}", file=sys.stderr, flush=True)
        command = [sys.executable, "-I", "-B", "-c", RUN_MODULE, Path(name).stem]
        try:
            result = subprocess.run(command, cwd=root, timeout=30, check=False)
        except subprocess.TimeoutExpired:
            print(f"{name} exceeded 30 seconds", file=sys.stderr)
            return 124
        except OSError as error:
            print(f"Cannot run {name}: {error}", file=sys.stderr)
            return 1
        if result.returncode:
            return result.returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
