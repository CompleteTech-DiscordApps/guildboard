"""Describe how one synthetic latency tail changes when an editor is omitted.

The input is paired synthetic ``Offer`` and ``Observation`` data. This module
does not run a workload, estimate uncertainty, or make a readiness claim.
"""

from __future__ import annotations

import bisect
import math
from collections.abc import Mapping, Sequence
from typing import Any

from scripts.verification.t12_load_statistics import OUTCOMES, Observation
from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000
EDITOR_KEY_FIELDS = ("guild_index", "board_index", "editor_index")


def _nearest_rank(sorted_values: list[tuple[float, tuple[int, int, int]]], percentile: int) -> float | None:
    if not sorted_values:
        return None
    rank = (percentile * len(sorted_values) + 99) // 100
    return sorted_values[rank - 1][0]


def _rank_without_group(
    sorted_values: list[tuple[float, tuple[int, int, int]]],
    removed_positions: list[int],
    rank: int,
) -> float:
    """Select a retained rank by binary search without resorting the samples."""
    low = 0
    high = len(sorted_values) - 1
    while low < high:
        middle = (low + high) // 2
        retained_through_middle = middle + 1 - bisect.bisect_right(removed_positions, middle)
        if retained_through_middle >= rank:
            high = middle
        else:
            low = middle + 1
    return sorted_values[low][0]


def analyze_editor_tail_stability(
    rows: Sequence[tuple[Offer, Observation]],
    *,
    metric_name: str,
    percentile: int = 95,
) -> dict[str, Any]:
    """Summarize pooled and leave-one-editor-out nearest-rank latency.

    Editors are scoped by ``(guild_index, board_index, editor_index)``. Missing
    metric entries and ``None`` values both count as missing. The input is
    bounded, and the pooled sample population is sorted only once; each
    exclusion uses binary selection over that order.
    """
    if not isinstance(rows, (list, tuple)) or len(rows) > MAX_ROWS:
        raise ValueError("rows must be a bounded list or tuple")
    if not isinstance(metric_name, str) or not metric_name:
        raise ValueError("metric_name must be a nonempty string")
    if type(percentile) is not int or not 1 <= percentile <= 100:
        raise ValueError("percentile must be an integer from 1 through 100")

    groups: dict[tuple[int, int, int], dict[str, Any]] = {}
    values: list[tuple[float, tuple[int, int, int]]] = []
    pooled_outcomes = {name: 0 for name in sorted(OUTCOMES)}
    pooled_outcomes["missing"] = 0
    pooled_missing_metric = 0

    for index, row in enumerate(rows):
        if not isinstance(row, tuple) or len(row) != 2:
            raise ValueError(f"row {index} must pair an Offer and Observation")
        offer, observation = row
        if not isinstance(offer, Offer) or not isinstance(observation, Observation):
            raise ValueError(f"row {index} must pair an Offer and Observation")
        if not isinstance(observation.metrics_ms, Mapping):
            raise ValueError(f"row {index} metrics_ms must be a mapping")
        group = tuple(getattr(offer, name) for name in EDITOR_KEY_FIELDS)
        if any(type(value) is not int or value < 0 for value in group):
            raise ValueError(f"row {index} editor identity must use nonnegative integers")
        if observation.outcome is None:
            pooled_outcomes["missing"] += 1
        elif observation.outcome in OUTCOMES:
            pooled_outcomes[observation.outcome] += 1
        else:
            raise ValueError(f"row {index} has an unknown outcome")

        value = observation.metrics_ms.get(metric_name)
        if value is None:
            pooled_missing_metric += 1
        elif (isinstance(value, bool) or not isinstance(value, (int, float))
              or not math.isfinite(value) or value < 0):
            raise ValueError(f"row {index} metric {metric_name!r} must be finite and nonnegative")

        details = groups.setdefault(group, {
            "rows": 0,
            "missing_metric_count": 0,
            "outcomes": {name: 0 for name in sorted(OUTCOMES)} | {"missing": 0},
            "positions": [],
        })
        details["rows"] += 1
        if observation.outcome is None:
            details["outcomes"]["missing"] += 1
        else:
            details["outcomes"][observation.outcome] += 1
        if value is None:
            details["missing_metric_count"] += 1
        else:
            values.append((float(value), group))

    values.sort(key=lambda item: item[0])
    for position, (_, group) in enumerate(values):
        groups[group]["positions"].append(position)

    exclusions: list[dict[str, Any]] = []
    sampled_values: list[float] = []
    for group in sorted(groups):
        details = groups[group]
        remaining_count = len(values) - len(details["positions"])
        if remaining_count == 0:
            estimate = None
            status = "no_samples"
        else:
            rank = (percentile * remaining_count + 99) // 100
            estimate = _rank_without_group(values, details["positions"], rank)
            status = "sampled"
            sampled_values.append(estimate)
        exclusions.append({
            "guild_index": group[0],
            "board_index": group[1],
            "editor_index": group[2],
            "excluded_rows": details["rows"],
            "excluded_metric_samples": len(details["positions"]),
            "excluded_missing_metric_count": details["missing_metric_count"],
            "sample_count": remaining_count,
            "missing_metric_count": pooled_missing_metric - details["missing_metric_count"],
            "status": status,
            "nearest_rank_ms": estimate,
            "outcomes": {
                name: pooled_outcomes[name] - details["outcomes"][name]
                for name in pooled_outcomes
            },
        })

    return {
        "metric": metric_name,
        "percentile": percentile,
        "editor_identity": list(EDITOR_KEY_FIELDS),
        "pooled": {
            "sample_count": len(values),
            "missing_metric_count": pooled_missing_metric,
            "nearest_rank_ms": _nearest_rank(values, percentile),
            "outcomes": pooled_outcomes,
        },
        "leave_one_editor_out": exclusions,
        "range_ms": {
            "min": min(sampled_values) if sampled_values else None,
            "max": max(sampled_values) if sampled_values else None,
            "spread": max(sampled_values) - min(sampled_values) if sampled_values else None,
            "exclusion_count": len(exclusions),
            "sampled_exclusion_count": len(sampled_values),
        },
    }
