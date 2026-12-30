#!/usr/bin/env python3
"""Discover and run the complete local Python release test suite."""

from pathlib import Path
import sys
import unittest


REQUIRED_SUITES = ("test_stage_candidate.py", "test_compare_versions.py")


def discover(root: Path, pattern: str):
    release_dir = root / "tests" / "release"
    if not release_dir.is_dir():
        print(f"Release test directory is missing: {release_dir}", file=sys.stderr)
        return None

    loader = unittest.TestLoader()
    try:
        suite = loader.discover(
            str(release_dir), pattern=pattern, top_level_dir=str(release_dir)
        )
    except (ImportError, OSError, TypeError, ValueError) as error:
        print(f"Discovery failed for {pattern}: {error}", file=sys.stderr)
        return None
    if loader.errors:
        for error in loader.errors:
            print(f"Discovery failed for {pattern}: {error}", file=sys.stderr)
        return None
    return suite


def main() -> int:
    root = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(root))
    for pattern in REQUIRED_SUITES:
        suite = discover(root, pattern)
        count = suite.countTestCases() if suite is not None else 0
        print(f"{pattern}: {count} test(s)")
        if suite is None:
            return 1
        if count == 0:
            print(f"required suite {pattern} discovered no tests", file=sys.stderr)
            return 1

    suite = discover(root, "test*.py")
    if suite is None:
        return 1
    count = suite.countTestCases()
    print(f"Discovered {count} release tests")
    if count == 0:
        print("release suite discovered no tests", file=sys.stderr)
        return 1

    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
