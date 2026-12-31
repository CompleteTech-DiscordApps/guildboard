#!/usr/bin/env python3
"""Run the offline process suites from a checkout path with awkward characters."""

from pathlib import Path
import argparse
import os
import re
import subprocess
import sys
from tempfile import TemporaryDirectory


DEFAULT_SUITES = (
    ("tests/verification", "test_t12_fixture_harness.py"),
    ("tests/verification", "test_t12_cleanup_inventory.py"),
)
DEFAULT_TIMEOUT_SECONDS = 120


class SuiteError(RuntimeError):
    """A suite did not finish successfully with at least one test."""

    def __init__(self, message, exit_status=1):
        super().__init__(message)
        self.exit_status = exit_status


def run_suite(python, checkout, temp_root, suite_dir, pattern, timeout_seconds):
    """Run one unittest discovery command, rejecting timeouts and empty suites."""
    command = [
        str(python), "-B", "-m", "unittest", "discover", "-s", str(suite_dir),
        "-p", str(pattern), "-v",
    ]
    environment = os.environ.copy()
    environment.update({
        "TMPDIR": str(temp_root),
        "TEMP": str(temp_root),
        "TMP": str(temp_root),
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    try:
        result = subprocess.run(
            command,
            cwd=checkout,
            env=environment,
            check=False,
            timeout=timeout_seconds,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
    except subprocess.TimeoutExpired as error:
        output = error.stdout or ""
        if isinstance(output, bytes):
            output = output.decode("utf-8", errors="replace")
        raise SuiteError(
            f"suite timed out after {timeout_seconds}s: {pattern}\n{output}",
            exit_status=124,
        ) from error

    output = result.stdout or ""
    print(output, end="" if output.endswith("\n") or not output else "\n")
    if result.returncode and result.returncode != 5:
        raise SuiteError(
            f"suite exited {result.returncode}: {pattern}",
            exit_status=result.returncode,
        )
    counts = re.findall(r"^Ran (\d+) tests? in ", output, flags=re.MULTILINE)
    if not counts or int(counts[-1]) == 0:
        raise SuiteError(f"suite discovered zero tests: {pattern}", exit_status=5)
    if result.returncode:
        raise SuiteError(f"suite exited {result.returncode}: {pattern}", exit_status=result.returncode)
    return result.returncode


def run(checkout, temp_parent, python=sys.executable, suites=DEFAULT_SUITES,
        timeout_seconds=DEFAULT_TIMEOUT_SECONDS):
    checkout = Path(checkout).resolve(strict=True)
    temp_parent = Path(temp_parent).resolve(strict=True)
    if not checkout.is_dir():
        raise SuiteError("checkout must be a directory")
    if not temp_parent.is_dir():
        raise SuiteError("temporary parent must be a directory")
    if checkout == temp_parent or checkout in temp_parent.parents or temp_parent in checkout.parents:
        raise SuiteError("checkout and temporary parent must be separate directory trees")
    with TemporaryDirectory(prefix="guildboard fixture paths ", dir=temp_parent) as owned_root:
        temp_root = Path(owned_root)
        for suite_dir, pattern in suites:
            try:
                run_suite(python, checkout, temp_root, suite_dir, pattern, timeout_seconds)
            except SuiteError as error:
                print(f"fixture path lane failed: {error}", file=sys.stderr)
                return error.exit_status
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", required=True, type=Path)
    parser.add_argument("--temp-parent", required=True, type=Path)
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT_SECONDS)
    arguments = parser.parse_args(argv)
    if arguments.timeout < 1:
        parser.error("--timeout must be at least 1 second")
    try:
        return run(arguments.checkout, arguments.temp_parent,
                   timeout_seconds=arguments.timeout)
    except OSError as error:
        print(f"fixture path lane failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
