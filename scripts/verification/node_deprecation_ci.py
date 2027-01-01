#!/usr/bin/env python3
"""Run the dependency-free support fixture suites with fatal Node 24 deprecations."""

import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


SUITES = (
    "tests/engineering/clock-schedule-equivalence.test.mjs",
    "tests/engineering/fixture-worker-channel.test.mjs",
    "tests/engineering/fixture-visual-viewport.test.mjs",
)


def all_tests_passed(tap: str) -> bool:
    """Require a complete Node TAP summary with at least one executed test."""
    totals = re.findall(r"^# tests ([0-9]+)$", tap, re.M)
    if len(totals) != 1 or totals[0] == "0":
        return False
    expected = {"pass": totals[0], "fail": "0", "cancelled": "0", "skipped": "0", "todo": "0"}
    return all(
        re.findall(rf"^# {field} ([0-9]+)$", tap, re.M) == [value]
        for field, value in expected.items()
    )


def run_suite(node: str, root: Path, suite: str, env: dict[str, str], timeout: int) -> int:
    print(f"Running {suite}", flush=True)
    # With --test, Node can count an empty file as a passing test. Run each
    # node:test module directly so the flag and timeout apply to the test child.
    # Keep reporter output separate from anything the module logs to stdout.
    with tempfile.TemporaryDirectory() as directory:
        report = Path(directory) / "result.tap"
        result = subprocess.run(
            [node, "--throw-deprecation", "--test-reporter=tap",
             f"--test-reporter-destination={report}", suite],
            cwd=root, env=env, timeout=timeout,
        )
        tap = report.read_text(encoding="utf-8", errors="replace") if report.is_file() else ""
    sys.stdout.write(tap)
    if result.returncode:
        print(f"{suite}: Node exited with {result.returncode}", file=sys.stderr)
        return result.returncode
    if not all_tests_passed(tap):
        print(f"{suite}: no tests ran or the run was incomplete", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--node", default=os.environ.get("NODE_BINARY") or "node")
    parser.add_argument("--timeout", type=int, default=15, help="seconds per child (1 to 30)")
    args = parser.parse_args(argv)
    if not 1 <= args.timeout <= 30:
        parser.error("--timeout must be between 1 and 30 seconds")
    root = args.root.resolve()
    for suite in SUITES:
        if not (root / suite).is_file():
            print(f"Missing Node test suite: {suite}", file=sys.stderr)
            return 2

    # Do not let inherited Node flags disable the warnings under test.
    env = os.environ.copy()
    env.pop("NODE_OPTIONS", None)
    env.pop("NODE_NO_WARNINGS", None)
    current = "Node version check"
    try:
        version = subprocess.run(
            [args.node, "--version"], cwd=root, env=env, timeout=args.timeout,
            stdout=subprocess.PIPE, encoding="utf-8", errors="replace",
        )
        if version.returncode or not re.fullmatch(r"v24\.[0-9]+\.[0-9]+", version.stdout.strip()):
            print("Node 24 is required", file=sys.stderr)
            return 2
        print(f"Node {version.stdout.strip()} --throw-deprecation", flush=True)
        for current in SUITES:
            status = run_suite(args.node, root, current, env, args.timeout)
            if status:
                return status
    except subprocess.TimeoutExpired:
        print(f"{current}: timed out after {args.timeout} seconds", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"{current}: Node check failed: {error.strerror}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
