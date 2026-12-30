"""Review independent synthetic repetitions against proposed GB-T12.S1 conditions.

This tool preserves each supplied run separately. It does not pool samples,
generate workloads, contact an environment, or make operational SLO decisions.
"""

from __future__ import annotations

import argparse
import json
import math
from datetime import datetime
from pathlib import Path
from typing import Any

if __package__:
    from scripts.verification.t12_load_statistics import Observation, summarize_run
else:
    from t12_load_statistics import Observation, summarize_run


MIN_WARMUP_SECONDS = 60
MIN_STEADY_SECONDS = 900
MIN_MEASURED_NEW_COMMANDS = 10_000
REQUIRED_REPETITIONS = 3
PROPOSED_WORKLOAD = {
    "profile": "hot-board",
    "concurrent_editors": 25,
    "writes_per_editor_per_second": 4,
    "viewers": 16,
    "payload_bytes": 1024,
}


def _timestamp(value: Any, field: str) -> datetime:
    if not isinstance(value, str):
        raise ValueError(f"{field} must be an ISO timestamp string")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"{field} must be an ISO timestamp string") from exc
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(f"{field} must include a timezone")
    return parsed


def _nonempty_string(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field} must be a nonempty string")
    return value


def _observations(rows: Any, run_id: str) -> list[Observation]:
    if not isinstance(rows, list):
        raise ValueError(f"run {run_id}: observations must be a list")
    parsed = []
    for index, row in enumerate(rows):
        label = f"run {run_id} observation {index}"
        if not isinstance(row, dict):
            raise ValueError(f"{label} must be an object")
        metrics = row.get("metrics_ms", {})
        parsed.append(Observation(
            offered_at=_timestamp(row.get("offered_at"), f"{label} offered_at"),
            started_at=(None if row.get("started_at") is None else
                        _timestamp(row["started_at"], f"{label} started_at")),
            completed_at=(None if row.get("completed_at") is None else
                          _timestamp(row["completed_at"], f"{label} completed_at")),
            outcome=row.get("outcome"),
            metrics_ms=metrics,
        ))
    return parsed


def _calibration_issues(value: Any) -> list[str]:
    if not isinstance(value, dict):
        return ["missing_calibration"]
    method, reference, error = value.get("method"), value.get("reference"), value.get("error_ms")
    if not isinstance(method, str) or not method.strip():
        return ["missing_calibration"]
    if not isinstance(reference, str) or not reference.strip():
        return ["missing_calibration"]
    if (isinstance(error, bool) or not isinstance(error, (int, float)) or
            not math.isfinite(error) or error < 0):
        return ["missing_calibration"]
    return []


def review_baselines(document: dict[str, Any]) -> dict[str, Any]:
    """Return a per-repetition experimental eligibility report."""
    if not isinstance(document, dict) or not isinstance(document.get("runs"), list):
        raise ValueError("input must be an object with a runs list")
    runs = document["runs"]
    reports: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for index, run in enumerate(runs):
        if not isinstance(run, dict):
            raise ValueError(f"run {index} must be an object")
        run_id = _nonempty_string(run.get("run_id"), f"run {index} run_id")
        start = _timestamp(run.get("run_started_at"), f"run {run_id} run_started_at")
        warmup_end = _timestamp(run.get("warmup_ended_at"), f"run {run_id} warmup_ended_at")
        end = _timestamp(run.get("run_ended_at"), f"run {run_id} run_ended_at")
        observations = _observations(run.get("observations", []), run_id)
        statistics = summarize_run(
            observations,
            run_started_at=start,
            warmup_ended_at=warmup_end,
            run_ended_at=end,
        )
        issues: list[str] = []
        if run_id in seen_ids:
            issues.append("duplicate_run_id")
        seen_ids.add(run_id)
        warmup_seconds = (warmup_end - start).total_seconds()
        steady_seconds = (end - warmup_end).total_seconds()
        if warmup_seconds < MIN_WARMUP_SECONDS:
            issues.append("short_warmup")
        if steady_seconds < MIN_STEADY_SECONDS:
            issues.append("insufficient_steady_time")
        command_count = run.get("measured_new_commands")
        if (isinstance(command_count, bool) or not isinstance(command_count, int) or
                command_count < MIN_MEASURED_NEW_COMMANDS):
            issues.append("insufficient_measured_new_commands")
        workload = run.get("workload")
        if workload != PROPOSED_WORKLOAD:
            issues.append("incomparable_workload")
        issues.extend(_calibration_issues(run.get("calibration")))
        reports.append({
            "run_id": run_id,
            "evidence": "synthetic_fixture",
            "warmup_seconds": warmup_seconds,
            "steady_seconds": steady_seconds,
            "measured_new_commands": command_count,
            "workload": workload,
            "calibration": run.get("calibration"),
            "statistics": statistics,
            "issues": issues,
            "eligible_repetition": not issues,
        })

    repetition_issues = []
    if len(runs) < REQUIRED_REPETITIONS:
        repetition_issues.append("insufficient_independent_repetitions")
    return {
        "evidence_level": "experimental",
        "profile_conditions": {
            **PROPOSED_WORKLOAD,
            "minimum_warmup_seconds": MIN_WARMUP_SECONDS,
            "minimum_steady_seconds": MIN_STEADY_SECONDS,
            "minimum_measured_new_commands": MIN_MEASURED_NEW_COMMANDS,
            "required_independent_repetitions": REQUIRED_REPETITIONS,
        },
        "repetition_issues": repetition_issues,
        "runs": reports,
        "operational_slo_decisions": "pending",
        "actual_environment_verification": "pending",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="JSON input with individual synthetic runs")
    args = parser.parse_args()
    with args.input.open(encoding="utf-8") as source:
        report = review_baselines(json.load(source))
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
