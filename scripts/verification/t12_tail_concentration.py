"""Describe where synthetic slow observations occur within a measured run.

This is a diagnostic over supplied observations. It does not create load or
interpret the selected threshold as an acceptance target or SLO.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta

try:
    from .t12_load_statistics import Observation, summarize_run
except ImportError:  # direct execution with scripts/verification on sys.path
    from t12_load_statistics import Observation, summarize_run


# Keep the synthetic diagnostic bounded even when the requested width is tiny.
MAX_INTERVAL_COUNT = 10_000


def summarize_tail_concentration(
    observations: list[Observation] | tuple[Observation, ...],
    *,
    metric: str,
    threshold_ms: float,
    interval_seconds: float,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
) -> dict[str, object]:
    """Bucket measured offers by elapsed time and classify one metric.

    Offers at ``warmup_ended_at`` are measured, matching :func:`summarize_run`.
    Internal interval boundaries belong to the interval starting at that
    boundary. An offer exactly at ``run_ended_at`` belongs to the final
    interval, including when the run duration is an exact multiple of the
    interval width. A late completion remains attributed to its offer time.
    Requests needing more than 10,000 intervals are rejected to bound memory.
    The reported interval width is the effective microsecond-resolution width.
    Missing means that the metric is absent or explicitly ``None``.
    """
    if not isinstance(metric, str) or not metric:
        raise ValueError("metric must be a nonempty string")
    if (
        isinstance(threshold_ms, bool)
        or not isinstance(threshold_ms, (int, float))
        or not math.isfinite(threshold_ms)
        or threshold_ms < 0
    ):
        raise ValueError("threshold_ms must be finite and nonnegative")
    if (
        isinstance(interval_seconds, bool)
        or not isinstance(interval_seconds, (int, float))
        or not math.isfinite(interval_seconds)
        or interval_seconds <= 0
    ):
        raise ValueError("interval_seconds must be finite and positive")

    if not isinstance(observations, (list, tuple)):
        raise ValueError("observations must be a list or tuple")
    rows = observations
    run = summarize_run(
        rows,
        run_started_at=run_started_at,
        warmup_ended_at=warmup_ended_at,
        run_ended_at=run_ended_at,
    )
    duration = run_ended_at - warmup_ended_at
    width = float(interval_seconds)
    try:
        width_delta = timedelta(seconds=width)
    except OverflowError as exc:
        raise ValueError("interval_seconds is outside the supported datetime range") from exc
    if width_delta <= timedelta(0):
        raise ValueError("interval_seconds must be at least one microsecond")
    complete_intervals, remainder = divmod(duration, width_delta)
    interval_count = max(1, complete_intervals + bool(remainder))
    if interval_count > MAX_INTERVAL_COUNT:
        raise ValueError(
            f"interval count exceeds maximum of {MAX_INTERVAL_COUNT}"
        )
    buckets = [
        {
            "index": index,
            "start_seconds": (width_delta * index).total_seconds(),
            "end_seconds": min(width_delta * (index + 1), duration).total_seconds(),
            "partial": index == interval_count - 1 and bool(remainder),
            "offered": 0,
            "above_threshold": 0,
            "at_threshold": 0,
            "below_threshold": 0,
            "missing": 0,
        }
        for index in range(interval_count)
    ]
    measured_count = 0
    for item in rows:
        if item.offered_at < warmup_ended_at:
            continue
        measured_count += 1
        elapsed = item.offered_at - warmup_ended_at
        index = min(elapsed // width_delta, interval_count - 1)
        bucket = buckets[index]
        bucket["offered"] += 1
        value = item.metrics_ms.get(metric)
        if value is None:
            bucket["missing"] += 1
        elif value > threshold_ms:
            bucket["above_threshold"] += 1
        elif value == threshold_ms:
            bucket["at_threshold"] += 1
        else:
            bucket["below_threshold"] += 1

    if measured_count != run["offered"]:
        raise RuntimeError("tail population does not reconcile with summarize_run")

    totals = {
        key: sum(bucket[key] for bucket in buckets)
        for key in ("above_threshold", "at_threshold", "below_threshold", "missing")
    }
    if sum(totals.values()) != run["offered"]:
        raise RuntimeError("metric categories do not reconcile with summarize_run")

    longest = current = 0
    idle: list[int] = []
    for bucket in buckets:
        if bucket["offered"] == 0:
            idle.append(bucket["index"])
        if bucket["above_threshold"]:
            current += 1
            longest = max(longest, current)
        else:
            current = 0

    return {
        "metric": metric,
        "threshold_ms": float(threshold_ms),
        "interval_seconds": width_delta.total_seconds(),
        "run_counts": {
            key: run[key]
            for key in ("offered", "started", "completed", "not_started", "outstanding")
        },
        "metric_counts": totals,
        "longest_consecutive_exceedance_intervals": longest,
        "idle_interval_indices": idle,
        "final_interval_partial": buckets[-1]["partial"],
        "intervals": buckets,
    }
