"""Compare synthetic T12 load observations across a shared cohort mix.

This module summarizes supplied observations only. It does not run a workload
or decide whether either trial meets an acceptance budget.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from fractions import Fraction


MAX_OBSERVATIONS = 16384
OUTCOMES = frozenset({"success", "timeout", "loss", "conflict", "rejection", "throttle"})


@dataclass(frozen=True)
class CohortObservation:
    """One offered synthetic attempt identified by a caller-defined cohort."""

    cohort_key: str
    outcome: str | None = None
    metrics_ms: Mapping[str, float | None] = field(default_factory=dict)


def _nearest_rank(values: list[float], percentile: int) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[math.ceil(percentile * len(ordered) / 100) - 1]


def _valid_measurement(value: object) -> bool:
    return (
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and math.isfinite(value)
        and value >= 0
    )


def _validate_rows(observations: object, known_cohorts: set[str]) -> list[CohortObservation]:
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_OBSERVATIONS:
        raise ValueError("invalid or oversized observations")
    for index, item in enumerate(observations):
        if not isinstance(item, CohortObservation):
            raise ValueError(f"observation {index} must be a CohortObservation")
        if not isinstance(item.cohort_key, str) or not item.cohort_key or item.cohort_key not in known_cohorts:
            raise ValueError(f"observation {index} has an unknown or invalid cohort key")
        if item.outcome is not None and (
            not isinstance(item.outcome, str) or item.outcome not in OUTCOMES
        ):
            raise ValueError(f"observation {index} has an unknown outcome")
        if not isinstance(item.metrics_ms, Mapping):
            raise ValueError(f"observation {index} metrics_ms must be a mapping")
        for name, value in item.metrics_ms.items():
            if not isinstance(name, str) or not name:
                raise ValueError(f"observation {index} metric names must be nonempty strings")
            if value is not None and not _valid_measurement(value):
                raise ValueError(f"observation {index} metric {name!r} must be finite and nonnegative")
    return list(observations)


def _summarize(rows: list[CohortObservation], cohorts: tuple[str, ...], metric: str) -> dict[str, object]:
    by_cohort: dict[str, list[CohortObservation]] = {key: [] for key in cohorts}
    for item in rows:
        by_cohort[item.cohort_key].append(item)

    def one(items: list[CohortObservation]) -> dict[str, object]:
        values = [item.metrics_ms[metric] for item in items if metric in item.metrics_ms]
        samples = [float(value) for value in values if value is not None]
        return {
            "offered": len(items),
            "success_count": sum(item.outcome == "success" for item in items),
            "metrics": {
                metric: {
                    "sample_count": len(samples),
                    "missing_count": len(items) - len(samples),
                    "p95_ms": _nearest_rank(samples, 95),
                    "p99_ms": _nearest_rank(samples, 99),
                }
            },
            "_successful_metric_values": [
                float(item.metrics_ms[metric])
                for item in items
                if item.outcome == "success"
                and metric in item.metrics_ms
                and item.metrics_ms[metric] is not None
            ],
            "_successful_metric_missing": any(
                item.outcome == "success"
                and (metric not in item.metrics_ms or item.metrics_ms[metric] is None)
                for item in items
            ),
        }

    per_cohort = {key: one(by_cohort[key]) for key in cohorts}
    pooled = one(rows)
    pooled["cohort_counts"] = {key: len(by_cohort[key]) for key in cohorts}
    return {"pooled": pooled, "per_cohort": per_cohort}


def _mix_fraction(summary: dict[str, object], weights: Mapping[str, int], bound: float) -> dict[str, object]:
    per_cohort = summary["per_cohort"]
    absent = [key for key in weights if per_cohort[key]["offered"] == 0]
    missing = [
        key for key in weights
        if per_cohort[key]["_successful_metric_missing"]
    ]
    sufficient = not absent and not missing
    fraction = None
    if sufficient:
        total_weight = sum(weights.values())
        fraction = sum(
            (
                Fraction(weights[key], total_weight)
                * Fraction(
                    sum(value <= bound for value in per_cohort[key]["_successful_metric_values"]),
                    per_cohort[key]["offered"],
                )
            )
            for key in weights
        )
    for item in per_cohort.values():
        item.pop("_successful_metric_values", None)
        item.pop("_successful_metric_missing", None)
    summary["pooled"].pop("_successful_metric_values", None)
    return {
        "within_bound_fraction": fraction,
        "coverage": {
            "sufficient": sufficient,
            "absent_cohorts": absent,
            "missing_metric_cohorts": missing,
        },
    }


def compare_cohort_mix(
    reference: list[CohortObservation] | tuple[CohortObservation, ...],
    candidate: list[CohortObservation] | tuple[CohortObservation, ...],
    *,
    metric: str,
    time_bound_ms: float,
    reference_mix: Mapping[str, int],
) -> dict[str, object]:
    """Compare pooled and within-cohort summaries under one common mix.

    The reference mix is expressed as positive integer weights. Within each
    cohort, the exact fraction counts successful attempts whose selected metric
    is at or below the bound over all offered attempts. A missing metric on any
    successful attempt makes that trial's weighted fraction unavailable.
    """
    if not isinstance(metric, str) or not metric:
        raise ValueError("metric must be a nonempty string")
    if not _valid_measurement(time_bound_ms):
        raise ValueError("time_bound_ms must be finite and nonnegative")
    if not isinstance(reference_mix, Mapping) or not reference_mix:
        raise ValueError("reference_mix must be a nonempty mapping")
    weights = dict(reference_mix)
    if any(
        not isinstance(key, str) or not key
        or isinstance(weight, bool) or not isinstance(weight, int) or weight <= 0
        for key, weight in weights.items()
    ):
        raise ValueError("reference_mix must contain nonempty cohort keys and positive integer weights")
    cohorts = tuple(sorted(weights))
    reference_rows = _validate_rows(reference, set(cohorts))
    candidate_rows = _validate_rows(candidate, set(cohorts))

    ref = _summarize(reference_rows, cohorts, metric)
    cand = _summarize(candidate_rows, cohorts, metric)
    result = {
        "reference": ref["pooled"],
        "candidate": cand["pooled"],
        "cohorts": {
            key: {
                "reference": ref["per_cohort"][key],
                "candidate": cand["per_cohort"][key],
            }
            for key in cohorts
        },
    }
    ref_mix = _mix_fraction(ref, weights, float(time_bound_ms))
    candidate_mix = _mix_fraction(cand, weights, float(time_bound_ms))
    result["reference_mix"] = ref_mix
    result["candidate_mix"] = candidate_mix
    return result
