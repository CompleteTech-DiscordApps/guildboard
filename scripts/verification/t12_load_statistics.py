"""Summarize one bounded synthetic load run for GB-T12.04.01.T1 (#413).

This module only summarizes supplied observations. It does not generate a
workload, contact a host, or assess a profile against an acceptance budget.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime
from typing import Mapping


OUTCOMES = frozenset({"success", "timeout", "loss", "conflict", "rejection", "throttle"})


@dataclass(frozen=True)
class Observation:
    """One offered unit of work and its explicit synthetic observations.

    ``completed_at`` marks a terminally observed attempt, including a failed
    attempt. ``outcome`` preserves its category independently. Missing metric
    values are represented by ``None`` and are excluded from percentile samples.
    """

    offered_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    outcome: str | None = None
    metrics_ms: Mapping[str, float | None] = field(default_factory=dict)


def _validate_timestamp(name: str, value: datetime) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def _nearest_rank(values: list[float], percentile: int) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(percentile * len(ordered) / 100)
    return ordered[rank - 1]


def summarize_run(
    observations: list[Observation] | tuple[Observation, ...],
    *,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
) -> dict[str, object]:
    """Return counts and nearest-rank p95/p99 for the measured portion.

    Warmup membership is determined by offer time: offers before
    ``warmup_ended_at`` are excluded from every measured total and distribution.
    All input rows are validated, including excluded warmup rows, so malformed
    timestamps cannot be hidden by warmup filtering.
    """

    for name, value in (
        ("run_started_at", run_started_at),
        ("warmup_ended_at", warmup_ended_at),
        ("run_ended_at", run_ended_at),
    ):
        _validate_timestamp(name, value)
    if not run_started_at <= warmup_ended_at <= run_ended_at:
        raise ValueError("run timestamps must satisfy start <= warmup end <= run end")

    measured: list[Observation] = []
    for index, observation in enumerate(observations):
        if not isinstance(observation, Observation):
            raise ValueError(f"observation {index} must be an Observation")
        for label, stamp in (
            ("offered_at", observation.offered_at),
            ("started_at", observation.started_at),
            ("completed_at", observation.completed_at),
        ):
            if stamp is not None:
                _validate_timestamp(f"observation {index} {label}", stamp)
        if not run_started_at <= observation.offered_at <= run_ended_at:
            raise ValueError(f"observation {index} offered_at is outside the run")
        if observation.started_at is not None:
            if not observation.offered_at <= observation.started_at <= run_ended_at:
                raise ValueError(f"observation {index} started_at is out of order")
        if observation.completed_at is not None:
            if observation.started_at is None:
                raise ValueError(f"observation {index} completed without starting")
            if not observation.started_at <= observation.completed_at <= run_ended_at:
                raise ValueError(f"observation {index} completed_at is out of order")
        if observation.outcome is not None and observation.outcome not in OUTCOMES:
            raise ValueError(f"observation {index} has an unknown outcome")
        if not isinstance(observation.metrics_ms, Mapping):
            raise ValueError(f"observation {index} metrics_ms must be a mapping")
        for metric, value in observation.metrics_ms.items():
            if not isinstance(metric, str) or not metric:
                raise ValueError(f"observation {index} metric names must be nonempty strings")
            if value is not None and (
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(value)
                or value < 0
            ):
                raise ValueError(f"observation {index} metric {metric!r} must be finite and nonnegative")
        if observation.offered_at >= warmup_ended_at:
            measured.append(observation)

    started = [item for item in measured if item.started_at is not None]
    completed = [item for item in measured if item.completed_at is not None]
    scheduling_lag = [
        (item.started_at - item.offered_at).total_seconds() * 1000
        for item in started
        if item.started_at is not None
    ]
    outcome_counts = {outcome: 0 for outcome in sorted(OUTCOMES)}
    for item in measured:
        if item.outcome is not None:
            outcome_counts[item.outcome] += 1

    metric_names = sorted({name for item in measured for name in item.metrics_ms})
    metric_summaries: dict[str, dict[str, int | float | None]] = {}
    for name in metric_names:
        supplied = [item.metrics_ms[name] for item in measured if name in item.metrics_ms]
        samples = [float(value) for value in supplied if value is not None]
        metric_summaries[name] = {
            "sample_count": len(samples),
            "missing_count": sum(value is None for value in supplied),
            "p95_ms": _nearest_rank(samples, 95),
            "p99_ms": _nearest_rank(samples, 99),
        }

    return {
        "offered": len(measured),
        "started": len(started),
        "completed": len(completed),
        "not_started": len(measured) - len(started),
        "outstanding": len(started) - len(completed),
        "outcomes": outcome_counts,
        "scheduling_lag_ms": {
            "sample_count": len(scheduling_lag),
            "p95": _nearest_rank(scheduling_lag, 95),
            "p99": _nearest_rank(scheduling_lag, 99),
        },
        "metrics": metric_summaries,
    }
