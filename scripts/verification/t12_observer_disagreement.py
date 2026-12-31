#!/usr/bin/env python3
"""Compare two independent manual observations against the audited roster.

This is optional review support. It reports differences and coverage only; it
does not qualify evidence or make a gate decision.
"""
import argparse
import json
import sys

try:
    from . import t12_manual_observations as manual
    from . import t12_regression_matrix as matrix
except ImportError:
    import t12_manual_observations as manual
    import t12_regression_matrix as matrix


_OBSERVATION_FIELDS = frozenset((
    "candidateSha", "platform", "environment", "task", "gate", "case",
    "observer", "outcome",
))
_OUTCOMES = frozenset(("pass", "fail", "blocked", "not_run"))


def _invalid():
    raise ValueError("invalid observation input")


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _records(records):
    if not isinstance(records, list):
        _invalid()
    clean = []
    for record in records:
        if not isinstance(record, dict) or set(record) != _OBSERVATION_FIELDS:
            _invalid()
        if any(not _text(record[field]) for field in _OBSERVATION_FIELDS):
            _invalid()
        if record["gate"] not in matrix.GATES or record["outcome"] not in _OUTCOMES:
            _invalid()
        clean.append(dict(record))
    return clean


def _roster_cases(roster, environment, task):
    if not isinstance(roster, list):
        _invalid()
    expected = set()
    for row in roster:
        if not isinstance(row, dict) or not _text(row.get("id")) or not _text(row.get("environment")):
            _invalid()
        if not isinstance(row.get("gate"), str) or row["gate"] not in matrix.GATES:
            _invalid()
        cases = row.get("cases")
        if not isinstance(cases, list) or any(not _text(case) for case in cases):
            _invalid()
        if len(cases) != len(set(cases)):
            _invalid()
        if row["id"] == task and row["environment"] == environment:
            expected.update((row["gate"], case) for case in cases)
    if not expected:
        _invalid()
    return expected


def _index(records, expected, candidate, platform, environment, task):
    selected = {}
    observers = set()
    for record in records:
        # Stale or out-of-scope records are not part of this comparison.
        if (record["candidateSha"], record["platform"], record["environment"], record["task"]) != (
            candidate, platform, environment, task
        ):
            continue
        key = (record["gate"], record["case"])
        if key not in expected:
            continue
        if key in selected:
            _invalid()
        selected[key] = record["outcome"]
        observers.add(record["observer"])
    return selected, observers


def compare(roster, left, right, *, candidate, platform, environment, task):
    """Compare observation lists, using the roster as the expected-case set."""
    if not all(_text(value) for value in (candidate, platform, environment, task)):
        _invalid()
    expected = _roster_cases(roster, environment, task)
    left_records, right_records = _records(left), _records(right)
    left_map, left_observers = _index(left_records, expected, candidate, platform, environment, task)
    right_map, right_observers = _index(right_records, expected, candidate, platform, environment, task)
    if left_observers & right_observers:
        _invalid()

    observed_both = sorted(left_map.keys() & right_map.keys())
    as_rows = lambda keys: [{"gate": gate, "case": case} for gate, case in keys]
    disagreements = [
        {"gate": gate, "case": case, "left": left_map[(gate, case)], "right": right_map[(gate, case)]}
        for gate, case in observed_both if left_map[(gate, case)] != right_map[(gate, case)]
    ]
    shared_failures = [
        {"gate": gate, "case": case, "left": "fail", "right": "fail"}
        for gate, case in observed_both if left_map[(gate, case)] == right_map[(gate, case)] == "fail"
    ]
    return {
        "candidateSha": candidate,
        "platform": platform,
        "environment": environment,
        "task": task,
        "outcomeDisagreements": disagreements,
        "missingFromLeft": as_rows(sorted(expected - left_map.keys())),
        "missingFromRight": as_rows(sorted(expected - right_map.keys())),
        "sharedFailures": shared_failures,
        "agreement": as_rows(sorted(key for key in observed_both if left_map[key] == right_map[key])),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("left", help="JSON observation array for the first reviewer")
    parser.add_argument("right", help="JSON observation array for the second reviewer")
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--platform", required=True)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--task", required=True)
    options = parser.parse_args(argv)
    try:
        audit = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        roster = manual.roster(audit, "all")
        with open(options.left, encoding="utf-8") as stream:
            left = json.load(stream)
        with open(options.right, encoding="utf-8") as stream:
            right = json.load(stream)
        result = compare(roster, left, right, candidate=options.candidate,
                         platform=options.platform, environment=options.environment,
                         task=options.task)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, json.JSONDecodeError):
        print("Invalid observer comparison input", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
