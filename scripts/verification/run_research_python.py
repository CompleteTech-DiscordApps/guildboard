#!/usr/bin/env python3
"""Run research fixture unittest suites one directory at a time."""

from __future__ import annotations

import argparse
import math
import subprocess
import sys
from pathlib import Path


_TIMEOUT_EXIT = 124
_REAP_SECONDS = 2

_CHILD = r"""
import sys
import unittest
from pathlib import Path

root = Path(sys.argv[1]).resolve()
suite = Path(sys.argv[2]).resolve()
sys.path[:0] = [str(suite), str(root)]
tests = unittest.defaultTestLoader.discover(
    start_dir=str(suite), top_level_dir=str(suite)
)
result = unittest.TextTestRunner(verbosity=2).run(tests)
if result.testsRun == 0:
    print(f"error: no tests discovered in {suite}", file=sys.stderr)
    raise SystemExit(2)
raise SystemExit(0 if result.wasSuccessful() else 1)
"""


def _timeout_seconds(value: str) -> float:
    message = "must be a finite number greater than zero"
    try:
        seconds = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError(message) from None
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError(message)
    return seconds


def _kill_and_reap(child: subprocess.Popen[bytes], label: Path) -> None:
    try:
        child.kill()
    except OSError:
        # The child may have exited between the timeout and the kill.
        pass
    try:
        child.wait(timeout=_REAP_SECONDS)
    except (OSError, subprocess.TimeoutExpired):
        print(f"error: could not reap {label}", file=sys.stderr)


def has_discoverable_tests(directory: Path) -> bool:
    for child in directory.iterdir():
        if child.is_file() and child.name.startswith("test") and child.suffix == ".py":
            return True
        if child.is_dir() and (child / "__init__.py").is_file():
            if has_discoverable_tests(child):
                return True
    return False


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
        required=True,
        metavar="DIRECTORY",
        help="suite directory relative to --root; may be repeated",
    )
    parser.add_argument(
        "--timeout",
        type=_timeout_seconds,
        default=60.0,
        metavar="SECONDS",
        help="maximum seconds per suite (default %(default)g). Any timeout sets exit status 124.",
    )
    parser.add_argument(
        "--check-inventory",
        action="store_true",
        help="require configured research-fixtures suites to match discoverable suites",
    )
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        parser.error(f"repository root is not a directory: {root}")

    suites: list[Path] = []
    seen: set[Path] = set()
    for value in args.suite:
        candidate = (root / value).resolve()
        try:
            candidate.relative_to(root)
        except ValueError:
            print(f"error: suite must be inside repository root: {value}", file=sys.stderr)
            return 2
        if not candidate.is_dir():
            print(f"error: suite directory is missing: {value}", file=sys.stderr)
            return 2
        if candidate in seen:
            print(f"error: duplicate suite: {value}", file=sys.stderr)
            return 2
        seen.add(candidate)
        suites.append(candidate)

    if args.check_inventory:
        fixture_root = (root / "research-fixtures").resolve()
        configured: set[Path] = set()
        for suite in suites:
            try:
                suite.relative_to(fixture_root)
            except ValueError:
                continue
            configured.add(suite)
        discoverable = {
            directory.resolve()
            for directory in fixture_root.iterdir()
            if directory.is_dir()
            and has_discoverable_tests(directory)
        } if fixture_root.is_dir() else set()
        missing = sorted(path.relative_to(root).as_posix() for path in discoverable - configured)
        stale = sorted(path.relative_to(root).as_posix() for path in configured - discoverable)
        if missing or stale:
            details = []
            if missing:
                details.append("unconfigured: " + ", ".join(missing))
            if stale:
                details.append("not discoverable: " + ", ".join(stale))
            print(
                "error: research fixture suite inventory mismatch ("
                + "; ".join(details)
                + ")",
                file=sys.stderr,
            )
            return 2

    status = 0
    timed_out = False
    for suite in suites:
        label = suite.relative_to(root)
        print(f"\n== {label} ==", flush=True)
        # Popen's context manager would wait indefinitely on exit after a failed reap.
        child = subprocess.Popen(
            [sys.executable, "-I", "-c", _CHILD, str(root), str(suite)],
            cwd=root,
        )
        try:
            code = child.wait(timeout=args.timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            print(f"error: {label} timed out after {args.timeout:g}s", file=sys.stderr)
            continue
        finally:
            if child.returncode is None:
                _kill_and_reap(child, label)
        if code:
            status = code
    return _TIMEOUT_EXIT if timed_out else status


if __name__ == "__main__":
    raise SystemExit(main())
