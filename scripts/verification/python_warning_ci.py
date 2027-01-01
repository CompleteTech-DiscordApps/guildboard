#!/usr/bin/env python3
"""Compile tracked verification scripts and run focused tests with strict warnings."""

from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys
import warnings


DEFAULT_SUITES = (
    "test_t12_case_accounting.py",
    "test_t12_load_statistics.py",
)
WARNING_OPTIONS = (
    "-W", "error::SyntaxWarning",
    "-W", "error::DeprecationWarning",
)


def tracked_scripts(root: Path) -> list[str]:
    result = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z", "--", "scripts/verification"],
        capture_output=True,
        check=False,
    )
    if result.returncode:
        detail = result.stderr.decode("utf-8", "replace").strip()
        raise RuntimeError(f"could not list tracked verification scripts: {detail}")
    return sorted(
        path.decode("utf-8") for path in result.stdout.split(b"\0")
        if path.endswith(b".py")
    )


def compile_sources(root: Path) -> int:
    try:
        sources = tracked_scripts(root)
    except (OSError, RuntimeError) as error:
        print(str(error), file=sys.stderr)
        return 2
    if not sources:
        print("no tracked verification scripts found under scripts/verification", file=sys.stderr)
        return 2
    failed = False
    for relative in sources:
        path = root / relative
        try:
            source = path.read_text(encoding="utf-8")
            with warnings.catch_warnings():
                warnings.simplefilter("error", SyntaxWarning)
                warnings.simplefilter("error", DeprecationWarning)
                compile(source, relative, "exec", dont_inherit=True)
        except (OSError, SyntaxError, Warning) as error:
            kind = ("SyntaxWarning" if isinstance(error, SyntaxError)
                    and "invalid escape sequence" in str(error) else type(error).__name__)
            print(f"{relative}: {kind}: {error}", file=sys.stderr)
            failed = True
    if failed:
        return 1
    print(f"Compiled {len(sources)} tracked verification scripts")
    return 0


def run_suite(root: Path, pattern: str) -> int:
    if not pattern or Path(pattern).name != pattern or not pattern.endswith(".py"):
        print(f"invalid suite pattern: {pattern!r}", file=sys.stderr)
        return 2
    suite_dir = root / "tests" / "verification"
    if not suite_dir.is_dir() or not any(suite_dir.glob(pattern)):
        print(f"{pattern}: matched no tests under tests/verification", file=sys.stderr)
        return 2
    command = [
        sys.executable, "-B", *WARNING_OPTIONS,
        "-m", "unittest", "discover", "-s", "tests/verification",
        "-p", pattern, "-v",
    ]
    print(f"Running {pattern} with SyntaxWarning and DeprecationWarning as errors", flush=True)
    try:
        result = subprocess.run(command, cwd=root, check=False)
    except OSError as error:
        print(f"{pattern}: could not start test runner: {error}", file=sys.stderr)
        return 1
    return result.returncode


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--suite", action="append", dest="suites",
                        help="test filename pattern (may be repeated)")
    parser.add_argument("--compile-only", action="store_true",
                        help="compile tracked verification scripts without running tests")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        print(f"repository root is missing: {root}", file=sys.stderr)
        return 2
    code = compile_sources(root)
    if code or args.compile_only:
        return code
    suites = args.suites if args.suites is not None else list(DEFAULT_SUITES)
    if not suites:
        print("no test suites requested", file=sys.stderr)
        return 2
    for pattern in suites:
        code = run_suite(root, pattern)
        if code:
            return code
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
