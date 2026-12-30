#!/usr/bin/env python3
"""Check T12 JSON reports for reproducibility across Python hash seeds."""

import json
import os
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
SEEDS = ("1", "8675309")
COMMANDS = (
    ("regression matrix", (sys.executable, "-B", "scripts/verification/t12_regression_matrix.py", "--report")),
    ("manual observation roster", (sys.executable, "-B", "scripts/verification/t12_manual_observations.py")),
)
MAX_LOCATION = 160


class ReportError(ValueError):
    """A report process did not produce one valid JSON document."""


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ReportError(f"repeated JSON key {key!r}")
        result[key] = value
    return result


def _reject_non_json_constant(value):
    raise ReportError(f"invalid JSON constant {value}")


def decode_report(output, label):
    if not output.strip():
        raise ReportError(f"{label}: empty JSON output")
    try:
        return json.loads(
            output,
            object_pairs_hook=_unique_object,
            parse_constant=_reject_non_json_constant,
        )
    except (json.JSONDecodeError, ReportError) as error:
        raise ReportError(f"{label}: invalid JSON ({error})") from error


def first_difference(left, right, path="$"):
    """Return a bounded JSON-style location, or None when values are equal."""
    if type(left) is not type(right):
        return path
    if isinstance(left, dict):
        keys = sorted(left.keys() | right.keys())
        for key in keys:
            child = f"{path}.{key}" if key.isidentifier() else f"{path}[{json.dumps(key)}]"
            if key not in left or key not in right:
                return child
            difference = first_difference(left[key], right[key], child)
            if difference is not None:
                return difference
        return None
    if isinstance(left, list):
        for index, (lvalue, rvalue) in enumerate(zip(left, right)):
            difference = first_difference(lvalue, rvalue, f"{path}[{index}]")
            if difference is not None:
                return difference
        if len(left) != len(right):
            return f"{path}[{min(len(left), len(right))}]"
        return None
    return None if left == right else path


def bounded(location):
    if len(location) <= MAX_LOCATION:
        return location
    return location[: MAX_LOCATION - 3] + "..."


def run_report(label, command, seed, *, cwd=ROOT, runner=subprocess.run):
    environment = os.environ.copy()
    environment["PYTHONHASHSEED"] = seed
    environment["PYTHONDONTWRITEBYTECODE"] = "1"
    try:
        result = runner(
            command,
            cwd=cwd,
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except (OSError, UnicodeDecodeError, subprocess.SubprocessError) as error:
        raise ReportError(f"{label} (seed {seed}): could not run ({type(error).__name__})") from error
    if result.returncode:
        raise ReportError(f"{label} (seed {seed}): exited with status {result.returncode}")
    return decode_report(result.stdout, f"{label} (seed {seed})")


def check_reports(commands=COMMANDS, seeds=SEEDS, *, cwd=ROOT, runner=subprocess.run):
    for label, command in commands:
        baseline = run_report(label, command, seeds[0], cwd=cwd, runner=runner)
        for seed in seeds[1:]:
            observed = run_report(label, command, seed, cwd=cwd, runner=runner)
            location = first_difference(baseline, observed)
            if location is not None:
                raise ReportError(
                    f"{label}: output differs for PYTHONHASHSEED {seeds[0]} and {seed} "
                    f"at {bounded(location)}"
                )


def main():
    try:
        check_reports()
    except ReportError as error:
        print(f"Report determinism check failed: {error}", file=sys.stderr)
        return 1
    print("T12 reports are reproducible across Python hash seeds.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
