"""Reconcile a synthetic scheduled load cohort through an explicit drain deadline.

This observer accounts only supplied attempt and terminal observations. It does
not issue requests, infer host behavior, or alter the original run summary.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime


OUTCOMES = frozenset({"success", "timeout", "loss", "conflict", "rejection", "throttle"})
_COMPLETED_OUTCOMES = OUTCOMES - {"timeout", "loss"}


@dataclass(frozen=True)
class ScheduledAttempt:
    """One uniquely scheduled request, including a request never started."""

    attempt_id: str
    scheduled_at: datetime
    started_at: datetime | None = None


@dataclass(frozen=True)
class TerminalObservation:
    """One observed terminal result; retries may report the same attempt again."""

    attempt_id: str
    observed_at: datetime
    outcome: str


def _timestamp(name: str, value: datetime) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def _cohort(attempts: list[ScheduledAttempt], first_by_id: dict[str, TerminalObservation],
            duplicate_counts: dict[str, int], stop_at: datetime,
            drain_deadline: datetime) -> dict[str, object]:
    outstanding = [item for item in attempts
                   if item.attempt_id not in first_by_id
                   or first_by_id[item.attempt_id].observed_at > stop_at]
    counts = {outcome: 0 for outcome in sorted(OUTCOMES)}
    late_counts = {outcome: 0 for outcome in sorted(OUTCOMES)}
    completed = timed_out = explicitly_lost = unresolved = late = 0
    for attempt in outstanding:
        observation = first_by_id.get(attempt.attempt_id)
        if observation is None:
            unresolved += 1
        elif observation.observed_at > drain_deadline:
            late += 1
            late_counts[observation.outcome] += 1
        else:
            counts[observation.outcome] += 1
            if observation.outcome == "timeout":
                timed_out += 1
            elif observation.outcome == "loss":
                explicitly_lost += 1
            elif observation.outcome in _COMPLETED_OUTCOMES:
                completed += 1
    return {
        "scheduled_at_stop": len(attempts),
        "outstanding_at_stop": len(outstanding),
        "completed_by_deadline": completed,
        "timed_out_by_deadline": timed_out,
        "explicitly_lost_by_deadline": explicitly_lost,
        "unresolved_at_deadline": unresolved + late,
        "late_confirmations": late,
        "outcomes_by_deadline": counts,
        "late_outcomes": late_counts,
        "not_started_at_stop": sum(item.started_at is None for item in outstanding),
        "duplicate_terminal_observations": sum(duplicate_counts.get(item.attempt_id, 0)
                                               for item in attempts),
        "conservation_total": completed + timed_out + explicitly_lost + unresolved + late,
    }


def reconcile_drain(
    attempts: Sequence[ScheduledAttempt],
    observations: Sequence[TerminalObservation],
    *,
    warmup_ended_at: datetime,
    stop_at: datetime,
    drain_deadline: datetime,
    measured_run_totals: Mapping[str, object],
) -> dict[str, object]:
    """Reconcile unique scheduled work at stop with evidence through a deadline.

    The first terminal observation by timestamp wins for each attempt. Later
    observations are counted as duplicates and cannot change its disposition.
    Results after the inclusive drain deadline remain unresolved at that
    deadline and are separately reported as late confirmations.
    """
    for name, stamp in (("warmup_ended_at", warmup_ended_at), ("stop_at", stop_at),
                        ("drain_deadline", drain_deadline)):
        _timestamp(name, stamp)
    if not warmup_ended_at <= stop_at <= drain_deadline:
        raise ValueError("timestamps must satisfy warmup end <= stop <= drain deadline")
    if not isinstance(attempts, Sequence) or isinstance(attempts, (str, bytes)):
        raise ValueError("attempts must be a sequence")
    if not isinstance(observations, Sequence) or isinstance(observations, (str, bytes)):
        raise ValueError("observations must be a sequence")
    if not isinstance(measured_run_totals, Mapping):
        raise ValueError("measured_run_totals must be a mapping")

    by_id: dict[str, ScheduledAttempt] = {}
    for index, attempt in enumerate(attempts):
        if not isinstance(attempt, ScheduledAttempt):
            raise ValueError(f"attempt {index} must be a ScheduledAttempt")
        if not isinstance(attempt.attempt_id, str) or not attempt.attempt_id:
            raise ValueError(f"attempt {index} has an invalid attempt_id")
        if attempt.attempt_id in by_id:
            raise ValueError("duplicate scheduled attempt_id")
        _timestamp(f"attempt {index} scheduled_at", attempt.scheduled_at)
        if not attempt.scheduled_at <= stop_at:
            raise ValueError(f"attempt {index} was scheduled after stop")
        if attempt.started_at is not None:
            _timestamp(f"attempt {index} started_at", attempt.started_at)
            if not attempt.scheduled_at <= attempt.started_at <= stop_at:
                raise ValueError(f"attempt {index} started_at is out of order")
        by_id[attempt.attempt_id] = attempt

    ordered: list[tuple[datetime, int, TerminalObservation]] = []
    for index, observation in enumerate(observations):
        if not isinstance(observation, TerminalObservation):
            raise ValueError(f"observation {index} must be a TerminalObservation")
        if observation.attempt_id not in by_id:
            raise ValueError(f"observation {index} refers to an unknown attempt")
        if not isinstance(observation.outcome, str) or observation.outcome not in OUTCOMES:
            raise ValueError(f"observation {index} has an unknown outcome")
        _timestamp(f"observation {index} observed_at", observation.observed_at)
        attempt = by_id[observation.attempt_id]
        if attempt.started_at is None or observation.observed_at < attempt.started_at:
            raise ValueError(f"observation {index} has no valid started attempt")
        ordered.append((observation.observed_at, index, observation))

    first_by_id: dict[str, TerminalObservation] = {}
    duplicate_counts: dict[str, int] = {}
    for _, _, observation in sorted(ordered, key=lambda row: (row[0], row[1])):
        if observation.attempt_id in first_by_id:
            duplicate_counts[observation.attempt_id] = duplicate_counts.get(observation.attempt_id, 0) + 1
        else:
            first_by_id[observation.attempt_id] = observation

    warmup = [item for item in by_id.values() if item.scheduled_at < warmup_ended_at]
    measured = [item for item in by_id.values() if item.scheduled_at >= warmup_ended_at]
    warmup_result = _cohort(warmup, first_by_id, duplicate_counts, stop_at, drain_deadline)
    measured_result = _cohort(measured, first_by_id, duplicate_counts, stop_at, drain_deadline)
    return {
        "evidence_class": "fixture",
        "warmup_carryover": warmup_result,
        "measured": measured_result,
        "measured_run_totals": dict(measured_run_totals),
    }
