"""Synthetic load deadline diagnostics for GB-T11.02.02.T1 and GB-T12.04.01.V1."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from scripts.verification.t12_load_statistics import OUTCOMES, Observation


MAX_ROWS = 1_000_000
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def _instant(stamp: datetime) -> timedelta:
    if not isinstance(stamp, datetime) or stamp.utcoffset() is None:
        raise ValueError("expected a timezone-aware datetime")
    # Use a common UTC origin so elapsed times include any change in offset.
    return stamp - _EPOCH


def summarize_deadline_outcomes(
    observations: list[Observation] | tuple[Observation, ...],
    *,
    latency_budget: timedelta,
    observation_cutoff_at: datetime,
) -> dict[str, Any]:
    """Partition offers by completion time and outcome through an inclusive cutoff.

    Each offer gets the caller's full budget, including time waiting to start.
    Completion exactly at the deadline counts as on time. Once the cutoff
    reaches the deadline, an absent completion counts as overdue. A later
    completion still counts toward unresolved_at_deadline. missed_before_start
    is the subset with no start by that deadline.

    A completion timestamp without an outcome records an unknown disposition.
    An outcome without a completion timestamp stays unresolved and is also
    tallied in untimed_outcomes. Optional metrics never supply event times.
    Only categories partition the offers. No release criteria are applied.
    """
    if type(observations) not in (list, tuple) or len(observations) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")
    if not isinstance(latency_budget, timedelta) or latency_budget <= timedelta(0):
        raise ValueError("latency_budget must be a positive timedelta")
    cutoff = _instant(observation_cutoff_at)

    categories = {
        "on_time_success": 0, "on_time_failure": 0, "on_time_unknown": 0,
        "late_success": 0, "late_failure": 0, "late_unknown": 0,
        "unresolved_overdue": 0, "unresolved_within_budget": 0,
    }
    untimed: Counter[str] = Counter()
    started_count = completed_count = 0
    unresolved_at_deadline = missed_before_start = 0
    for index, row in enumerate(observations):
        if not isinstance(row, Observation):
            raise ValueError(f"observation {index} must be an Observation")
        offered = _instant(row.offered_at)
        started = _instant(row.started_at) if row.started_at is not None else None
        completed = _instant(row.completed_at) if row.completed_at is not None else None
        if offered > cutoff:
            raise ValueError(f"observation {index} offered after cutoff")
        if started is not None and not offered <= started <= cutoff:
            raise ValueError(f"observation {index} start outside offer-to-cutoff interval")
        if completed is not None:
            if started is None:
                raise ValueError(f"observation {index} completed without starting")
            if not started <= completed <= cutoff:
                raise ValueError(f"observation {index} completion outside start-to-cutoff interval")
        outcome = row.outcome
        if outcome is not None and (type(outcome) is not str or outcome not in OUTCOMES):
            raise ValueError(f"observation {index} has an unknown outcome")

        started_count += started is not None
        if completed is None:
            missed = cutoff - offered >= latency_budget
            category = "unresolved_overdue" if missed else "unresolved_within_budget"
            if outcome is not None:
                untimed[outcome] += 1
        else:
            completed_count += 1
            missed = completed - offered > latency_budget
            timing = "late" if missed else "on_time"
            disposition = "unknown"
            if outcome is not None:
                disposition = "success" if outcome == "success" else "failure"
            category = f"{timing}_{disposition}"

        categories[category] += 1
        if missed:
            unresolved_at_deadline += 1
            if started is None or started - offered > latency_budget:
                missed_before_start += 1

    return {
        "evidence_class": "fixture",
        "offered": len(observations),
        "started": started_count,
        "completed": completed_count,
        "categories": categories,
        "unresolved_at_deadline": unresolved_at_deadline,
        "missed_before_start": missed_before_start,
        "untimed_outcomes": dict(sorted(untimed.items())),
    }
