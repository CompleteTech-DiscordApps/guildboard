#!/usr/bin/env python3
"""Run selected offline unittest modules in children and reject resource leaks."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile


_DEFAULT_SUITES = (
    "tests/verification/test_t12_fixture_harness.py",
    "tests/verification/test_t12_worker_overlap.py",
    "tests/verification/test_t11_backup_inventory.py",
)

_CHILD = r"""
import gc
import sys
import unittest
import warnings
from pathlib import Path

root = Path(sys.argv[1]).resolve()
suite_path = Path(sys.argv[2]).resolve()
marker = Path(sys.argv[3])
sys.path.insert(0, str(root))

class WarningSink:
    def __init__(self, marker_path):
        self.marker_path = marker_path

    def record(self):
        with open(self.marker_path, 'ab') as stream:
            stream.write(b'warning\n')

    def showwarning(self, message, category, filename, lineno, file=None, line=None):
        if issubclass(category, ResourceWarning):
            self.record()
        else:
            warnings._showwarning_orig(message, category, filename, lineno, file, line)

    def unraisable(self, error):
        if error.exc_type is not None and issubclass(error.exc_type, ResourceWarning):
            self.record()
        else:
            sys.__unraisablehook__(error)

sink = WarningSink(marker)
warnings._showwarning_orig = warnings.showwarning
warnings.showwarning = sink.showwarning
warnings.simplefilter('always', ResourceWarning)
sys.unraisablehook = sink.unraisable

if suite_path.is_dir():
    start_dir = suite_path
    pattern = 'test*.py'
else:
    start_dir = suite_path.parent
    pattern = suite_path.name
if not start_dir.is_dir():
    print('error: suite is missing', file=sys.stderr)
    raise SystemExit(2)

sys.path.insert(0, str(start_dir))
loader = unittest.defaultTestLoader
tests = loader.discover(start_dir=str(start_dir), pattern=pattern, top_level_dir=str(start_dir))
result = unittest.TextTestRunner(verbosity=2).run(tests)
count = result.testsRun
successful = result.wasSuccessful()
print(f'Executed {count} test cases.')
del result
del tests
test_modules = []
for name, module in tuple(sys.modules.items()):
    location = getattr(module, '__file__', None)
    if location is not None:
        try:
            Path(location).resolve().relative_to(start_dir.resolve())
        except ValueError:
            continue
        test_modules.append(name)
module = None
for name in test_modules:
    sys.modules.pop(name, None)
gc.collect()
if count == 0:
    print('error: suite executed zero test cases', file=sys.stderr)
    raise SystemExit(2)
raise SystemExit(0 if successful else 1)
"""


def _suite_path(root: Path, value: str) -> Path | None:
    candidate = (root / value).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    return candidate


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
        metavar="PATH",
        help="suite file or directory relative to --root; may be repeated",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=120.0,
        help="maximum seconds for each isolated suite child (default: 120)",
    )
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        parser.error(f"repository root is not a directory: {args.root}")
    if args.timeout <= 0:
        parser.error("timeout must be greater than zero")

    values = args.suite if args.suite is not None else list(_DEFAULT_SUITES)
    suites: list[Path] = []
    for value in values:
        suite = _suite_path(root, value)
        if suite is None:
            print("error: suite must be inside repository root", file=sys.stderr)
            return 2
        if not suite.exists():
            print(f"error: required suite is missing: {value}", file=sys.stderr)
            return 2
        if not (suite.is_file() or suite.is_dir()):
            print(f"error: suite is not a file or directory: {value}", file=sys.stderr)
            return 2
        suites.append(suite)
    if not suites:
        print("error: no suites selected", file=sys.stderr)
        return 2

    status = 0
    for suite in suites:
        label = suite.relative_to(root)
        print(f"\n== {label} ==", flush=True)
        with tempfile.TemporaryDirectory(prefix="gb-fixture-resource-") as temporary:
            marker = Path(temporary) / "resource-warning"
            try:
                completed = subprocess.run(
                    [sys.executable, "-I", "-c", _CHILD,
                     str(root), str(suite), str(marker)],
                    cwd=root,
                    check=False,
                    capture_output=True,
                    text=True,
                    timeout=args.timeout,
                )
            except subprocess.TimeoutExpired:
                print(f"error: suite timed out after {args.timeout:g} seconds")
                status = 1
                continue
            if completed.stdout:
                sys.stdout.write(completed.stdout)
            warned = marker.exists() and marker.stat().st_size > 0
            shutdown_warning = "resourcewarning" in completed.stderr.casefold()
            if completed.stderr and not shutdown_warning:
                sys.stderr.write(completed.stderr)
            if warned:
                print("error: ResourceWarning detected; warning contents suppressed")
                status = 1
            if shutdown_warning:
                print("error: ResourceWarning detected at child shutdown; warning contents suppressed")
                status = 1
            if completed.returncode:
                status = 1
    return status


if __name__ == "__main__":
    raise SystemExit(main())
