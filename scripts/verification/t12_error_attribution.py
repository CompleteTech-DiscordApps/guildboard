"""Reconcile synthetic T12 application errors with reviewed explanations.

This is an offline, read-only fixture utility. It does not generate load or
change the proposed T12 research matrix.
"""

from __future__ import annotations

import argparse
from fractions import Fraction
import json
import sys
from pathlib import Path


CANDIDATE_FRACTION = Fraction(1, 1000)
CATEGORIES = frozenset({
    "application_error",
    "conflict",
    "throttling",
    "dropped_offered_work",
    "generator_saturation",
})
EXPLANATION_STATES = frozenset({"explained", "contradictory"})


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def _record(value: object, label: str) -> dict:
    _require(type(value) is dict, f"{label}: expected object")
    return value


def _nonempty_string(record: dict, key: str, label: str) -> str:
    value = record.get(key)
    _require(type(value) is str and bool(value.strip()), f"{label}: invalid {key}")
    return value


def _nonnegative_int(value: object, label: str) -> int:
    _require(type(value) is int and value >= 0, f"{label}: expected nonnegative integer")
    return value


def _fraction_text(value: Fraction) -> str:
    return f"{value.numerator}/{value.denominator}"


def reconcile(run: object) -> dict:
    """Return per-run attribution without changing or pooling the input.

    Input fields:
      run_id: unique run label
      coverage_complete: whether this run's observations are fully captured
      eligible_volume: declared eligible command count, or null if unavailable
      observations: {observation_id, category} rows
      explanations: {run_id, observation_id, reviewed, state} rows

    Repeated explanations are retained in the output but do not multiply an
    observation. Any contradiction makes that application error unresolved.
    Explanations for another run or unknown observation are rejected as
    mismatches and cannot alter attribution.
    """
    source = _record(run, "run")
    run_id = _nonempty_string(source, "run_id", "run")
    coverage_complete = source.get("coverage_complete")
    _require(type(coverage_complete) is bool, "run: invalid coverage_complete")
    denominator_value = source.get("eligible_volume")
    denominator = None if denominator_value is None else _nonnegative_int(denominator_value, "eligible_volume")

    raw_observations = source.get("observations")
    _require(type(raw_observations) is list, "observations: expected array")
    observations = {}
    for index, raw in enumerate(raw_observations):
        item = _record(raw, f"observations[{index}]")
        observation_id = _nonempty_string(item, "observation_id", f"observations[{index}]")
        category = item.get("category")
        _require(type(category) is str and category in CATEGORIES,
                 f"observations[{index}]: invalid category")
        _require(observation_id not in observations, f"observations: duplicate id {observation_id}")
        observations[observation_id] = category

    raw_explanations = source.get("explanations")
    _require(type(raw_explanations) is list, "explanations: expected array")
    attached = {key: [] for key in observations}
    mismatched = []
    unreviewed = []
    for index, raw in enumerate(raw_explanations):
        item = _record(raw, f"explanations[{index}]")
        explanation_run = _nonempty_string(item, "run_id", f"explanations[{index}]")
        observation_id = _nonempty_string(item, "observation_id", f"explanations[{index}]")
        reviewed = item.get("reviewed")
        _require(type(reviewed) is bool, f"explanations[{index}]: invalid reviewed")
        state = item.get("state")
        _require(type(state) is str and state in EXPLANATION_STATES,
                 f"explanations[{index}]: invalid state")
        if explanation_run != run_id or observation_id not in observations:
            mismatched.append({"index": index, "run_id": explanation_run,
                               "observation_id": observation_id})
            continue
        if not reviewed:
            unreviewed.append({"index": index, "observation_id": observation_id,
                               "state": state})
            continue
        attached[observation_id].append(state)

    application_errors = []
    explained_count = 0
    unresolved_count = 0
    contradictory_count = 0
    for observation_id, category in observations.items():
        if category != "application_error":
            continue
        states = attached[observation_id]
        has_explanation = "explained" in states
        has_contradiction = "contradictory" in states
        if has_contradiction:
            attribution = "contradictory"
            contradictory_count += 1
            unresolved_count += 1
        elif has_explanation:
            attribution = "explained"
            explained_count += 1
        else:
            attribution = "unresolved"
            unresolved_count += 1
        application_errors.append({
            "observation_id": observation_id,
            "attribution": attribution,
            "explanation_count": len(states),
        })

    eligible = denominator is not None and denominator > 0 and coverage_complete
    fraction = Fraction(unresolved_count, denominator) if eligible else None
    comparison = "indeterminate"
    if fraction is not None:
        comparison = "at_or_below_candidate" if fraction <= CANDIDATE_FRACTION else "above_candidate"

    return {
        "run_id": run_id,
        "evidence_level": "synthetic_fixture",
        "candidate_fraction": _fraction_text(CANDIDATE_FRACTION),
        "numerator": unresolved_count,
        "denominator": denominator,
        "declared_denominator": denominator,
        "fraction": None if fraction is None else _fraction_text(fraction),
        "comparison": comparison,
        "reviewed_assertions_authenticated": False,
        "indeterminate_reason": (
            None if comparison != "indeterminate" else
            "missing_denominator" if denominator is None else
            "zero_eligible_volume" if denominator == 0 else
            "incomplete_observation_coverage"
        ),
        "coverage_complete": coverage_complete,
        "application_errors": application_errors,
        "explained_application_errors": explained_count,
        "unresolved_application_errors": unresolved_count,
        "contradictory_application_errors": contradictory_count,
        "rejected_mismatched_explanations": mismatched,
        "unreviewed_explanations": unreviewed,
        "other_failure_counts": {
            category: sum(value == category for value in observations.values())
            for category in sorted(CATEGORIES - {"application_error"})
        },
    }


def reconcile_document(value: object) -> dict:
    document = _record(value, "document")
    runs = document.get("runs")
    _require(type(runs) is list and bool(runs), "runs: expected nonempty array")
    results = [reconcile(run) for run in runs]
    ids = [result["run_id"] for result in results]
    _require(len(ids) == len(set(ids)), "runs: duplicate run_id")
    return {"version": 1, "evidence_level": "synthetic_fixture", "runs": results}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", type=Path, help="JSON document; stdin when omitted")
    args = parser.parse_args()
    try:
        raw = args.input.read_bytes() if args.input else sys.stdin.buffer.read()
        document = json.loads(raw)
        result = reconcile_document(document)
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as exc:
        print(f"Attribution error: {exc}", file=sys.stderr)
        return 2
    json.dump(result, sys.stdout, indent=2, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
