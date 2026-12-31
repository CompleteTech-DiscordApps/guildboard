"""Bound one metric's nearest-rank latencies for a synthetic GB-T12.04.01.T1 run.

Only nonnegativity is known about missing timings. No timeout durations,
measurements from other runs or performance targets enter these bounds.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from scripts.verification.t12_load_statistics import Observation, summarize_run


MAX_ROWS = 1_000_000


def _quantile(
    ordered: list[float], eligible: int, percentile: int
) -> dict[str, int | float | bool | None] | None:
    if not eligible:
        return None

    sampled = len(ordered)
    missing = eligible - sampled
    rank = (percentile * eligible + 99) // 100
    observed_rank = (percentile * sampled + 99) // 100

    # Unknowns can precede all samples at zero, shifting the rank by at
    # most their count. They can also exceed any finite value, leaving
    # the original rank bounded above only if enough samples exist.
    return {
        "rank": rank,
        "observed_ms": ordered[observed_rank - 1] if sampled else None,
        "lower_ms": ordered[rank - missing - 1] if rank > missing else 0.0,
        "upper_ms": ordered[rank - 1] if rank <= sampled else None,
        "upper_unbounded": rank > sampled,
    }


def summarize_latency_bounds(
    observations: list[Observation] | tuple[Observation, ...],
    eligible_by_offer: list[bool] | tuple[bool, ...],
    *,
    metric: str,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
) -> dict[str, Any]:
    """Report observed p95/p99 and sharp bounds over all eligible offers.

    Supply one boolean per input row, including warmup. Offer time selects
    the measured window. All measured offers contribute to run and outcome
    counts. Only eligible offers contribute timings for the named metric,
    with absent keys and explicit None both counted as missing.

    Each quantile is None for an empty eligible population. Otherwise rank
    refers to that population, observed_ms is None without samples, and an
    unbounded upper endpoint has upper_ms=None and upper_unbounded=True.
    """
    if not isinstance(metric, str) or not metric.strip():
        raise ValueError("metric must be a nonempty name")
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")
    if (
        not isinstance(eligible_by_offer, (list, tuple))
        or len(eligible_by_offer) != len(observations)
        or not all(isinstance(flag, bool) for flag in eligible_by_offer)
    ):
        raise ValueError("eligible_by_offer must supply one boolean per observation")

    # Validate every row before excluding warmup, ineligible or missing values.
    try:
        run: dict[str, Any] = summarize_run(
            observations,
            run_started_at=run_started_at,
            warmup_ended_at=warmup_ended_at,
            run_ended_at=run_ended_at,
        )
    except (TypeError, OverflowError) as error:
        raise ValueError("invalid observation or unrepresentable timing") from error

    eligible = 0
    samples: list[float] = []
    for row, applies in zip(observations, eligible_by_offer):
        if not applies or row.offered_at < warmup_ended_at:
            continue
        eligible += 1
        value = row.metrics_ms.get(metric)
        if value is not None:
            samples.append(float(value))
    samples.sort()

    return {
        "offered": run["offered"],
        "started": run["started"],
        "completed": run["completed"],
        "not_started": run["not_started"],
        "outstanding": run["outstanding"],
        "outcomes": run["outcomes"],
        "scheduling_lag_ms": run["scheduling_lag_ms"],
        "metric": metric,
        "eligible_count": eligible,
        "ineligible_count": run["offered"] - eligible,
        "sample_count": len(samples),
        "missing_count": eligible - len(samples),
        "quantiles": {f"p{p}": _quantile(samples, eligible, p) for p in (95, 99)},
    }
