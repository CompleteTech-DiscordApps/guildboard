"""Break bounded T12 load observations down by offered operation.

Input rows pair each registered ``Offer`` with its own ``Observation``. This
module summarizes supplied measurements only: it generates no load and does
not assess any latency budget.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

from scripts.verification.t12_load_statistics import Observation, summarize_run
from scripts.verification.t12_offered_schedule import Offer


OPERATION_CLASSES = ("modify", "create", "delete", "compound", "unknown")
MAX_ROWS = 1_000_000


def _nearest_rank(values: list[float], percentile: int) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(percentile * len(ordered) / 100)
    return ordered[rank - 1]


def summarize_operation_latency(
    rows: Sequence[tuple[Offer, Observation]],
    *,
    run_started_at,
    warmup_ended_at,
    run_ended_at,
) -> dict[str, Any]:
    """Summarize offered operation classes and pooled sample distributions.

    A row contains one offer and its observation. Warmup membership follows
    ``summarize_run`` and uses ``Observation.offered_at``. Unknown operation
    strings are retained in the explicit ``unknown`` class. A metric missing
    from a row or explicitly set to ``None`` contributes to that class's
    missing count whenever the metric appears anywhere in the measured run.
    """
    if not isinstance(rows, (list, tuple)) or len(rows) > MAX_ROWS:
        raise ValueError("rows must be a bounded list or tuple")

    offers: list[Offer] = []
    observations: list[Observation] = []
    seen: set[Offer] = set()
    classes: list[str] = []
    for index, row in enumerate(rows):
        if not isinstance(row, tuple) or len(row) != 2:
            raise ValueError(f"row {index} must pair an Offer and Observation")
        offer, observation = row
        if not isinstance(offer, Offer):
            raise ValueError(f"row {index} offer must be an Offer")
        if offer in seen:
            raise ValueError(f"row {index} duplicates an offer")
        seen.add(offer)
        if not isinstance(offer.operation, str) or not offer.operation:
            raise ValueError(f"row {index} operation must be a nonempty string")
        offers.append(offer)
        observations.append(observation)
        classes.append(offer.operation if offer.operation in OPERATION_CLASSES[:-1] else "unknown")

    # Reuse the canonical observer for timestamp, outcome, and metric checks.
    summarize_run(
        observations,
        run_started_at=run_started_at,
        warmup_ended_at=warmup_ended_at,
        run_ended_at=run_ended_at,
    )
    measured_indices = [
        index for index, item in enumerate(observations) if item.offered_at >= warmup_ended_at
    ]
    metric_names = sorted({
        name for index in measured_indices for name in observations[index].metrics_ms
    })
    metrics_by_class: dict[str, dict[str, list[float | None]]] = {
        operation: {name: [] for name in metric_names} for operation in OPERATION_CLASSES
    }
    counts = {
        operation: {"offered": 0, "started": 0, "terminal": 0, "successful": 0}
        for operation in OPERATION_CLASSES
    }

    for index in measured_indices:
        operation = classes[index]
        item = observations[index]
        counts[operation]["offered"] += 1
        counts[operation]["started"] += item.started_at is not None
        counts[operation]["terminal"] += item.completed_at is not None
        counts[operation]["successful"] += item.outcome == "success"
        for name in metric_names:
            metrics_by_class[operation][name].append(item.metrics_ms.get(name))

    def metric_summary(samples: list[float | None]) -> dict[str, int | float | None]:
        present = [float(value) for value in samples if value is not None]
        return {
            "sample_count": len(present),
            "missing_count": len(samples) - len(present),
            "p95_ms": _nearest_rank(present, 95),
            "p99_ms": _nearest_rank(present, 99),
        }

    result_classes: dict[str, Any] = {}
    for operation in OPERATION_CLASSES:
        result_classes[operation] = {
            **counts[operation],
            "metrics": {
                name: metric_summary(metrics_by_class[operation][name])
                for name in metric_names
            },
        }

    pooled_counts = {
        name: sum(counts[operation][name] for operation in OPERATION_CLASSES)
        for name in ("offered", "started", "terminal", "successful")
    }
    pooled_metrics = {
        name: metric_summary([
            observations[index].metrics_ms.get(name) for index in measured_indices
        ])
        for name in metric_names
    }
    return {"classes": result_classes, "pooled": {**pooled_counts, "metrics": pooled_metrics}}
