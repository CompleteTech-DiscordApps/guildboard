"""Report expected versus recorded metrics for one synthetic load run.

The inventory is positional: each entry describes the metrics applicable to
the observation at that position. ``None`` means that offer was not
applicable to any metric. Warmup offers follow :func:`summarize_run` and are
excluded from the measured report.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from scripts.verification.t12_load_statistics import Observation, summarize_run


def summarize_metric_coverage(
    observations: Sequence[Observation],
    expected_metrics_by_offer: Sequence[Iterable[str] | None],
    *,
    sample_totals: Mapping[str, int],
    run_started_at,
    warmup_ended_at,
    run_ended_at,
) -> dict[str, Any]:
    """Summarize coverage against a per-offer expected metric inventory.

    A missing key, an explicit ``None``, and a recorded zero are reported as
    separate states. Values recorded for a metric not expected on that offer
    are unexpected. Sample totals are checked against ``summarize_run``.
    Inventory entries align with input observations, including warmup rows;
    their metrics are validated but warmup rows do not affect counts.
    """
    stats = summarize_run(
        observations,
        run_started_at=run_started_at,
        warmup_ended_at=warmup_ended_at,
        run_ended_at=run_ended_at,
    )
    if isinstance(expected_metrics_by_offer, (str, bytes)) or not isinstance(
        expected_metrics_by_offer, Sequence
    ):
        raise ValueError("expected_metrics_by_offer must be a sequence aligned with observations")
    if len(expected_metrics_by_offer) != len(observations):
        raise ValueError("expected metrics inventory must have one entry per offer in the run")

    normalized: list[set[str] | None] = []
    all_expected: set[str] = set()
    for index, inventory in enumerate(expected_metrics_by_offer):
        if inventory is None:
            normalized.append(None)
            continue
        if isinstance(inventory, (str, bytes)) or not isinstance(inventory, Iterable):
            raise ValueError(f"expected metrics for offer {index} must be an iterable of names or None")
        names: set[str] = set()
        for name in inventory:
            if not isinstance(name, str) or not name:
                raise ValueError(f"expected metric names for offer {index} must be nonempty strings")
            if name in names:
                raise ValueError(f"duplicate expected metric {name!r} for offer {index}")
            names.add(name)
        normalized.append(names)
        all_expected.update(names)

    if not isinstance(sample_totals, Mapping):
        raise ValueError("sample_totals must be a mapping")
    for name, total in sample_totals.items():
        if not isinstance(name, str) or not name:
            raise ValueError("sample total metric names must be nonempty strings")
        if isinstance(total, bool) or not isinstance(total, int) or total < 0:
            raise ValueError(f"sample total for {name!r} must be a nonnegative integer")
    if set(sample_totals) != all_expected:
        raise ValueError("sample_totals must contain exactly the expected metric names")

    measured = [i for i, row in enumerate(observations) if row.offered_at >= warmup_ended_at]
    observed_names = {name for i in measured for name in observations[i].metrics_ms}
    all_names = sorted(all_expected | observed_names)
    coverage: dict[str, dict[str, int]] = {}
    for name in all_names:
        applicable = absent = missing = zero = recorded = unexpected = not_applicable = 0
        for index in measured:
            row = observations[index]
            inventory = normalized[index]
            if inventory is None or name not in inventory:
                not_applicable += 1
                if name in row.metrics_ms:
                    unexpected += 1
                continue
            applicable += 1
            if name not in row.metrics_ms:
                absent += 1
            elif row.metrics_ms[name] is None:
                missing += 1
            elif row.metrics_ms[name] == 0:
                zero += 1
            else:
                recorded += 1
        coverage[name] = {
            "applicable_offers": applicable,
            "not_applicable_offers": not_applicable,
            "absent_keys": absent,
            "explicit_missing_values": missing,
            "recorded_zero_values": zero,
            "recorded_nonzero_values": recorded,
            "unexpected_values": unexpected,
        }

    summarized_metrics = stats["metrics"]
    verified_totals: dict[str, int] = {}
    for name, supplied in sample_totals.items():
        metric_summary = summarized_metrics.get(name, {"sample_count": 0})
        actual = metric_summary["sample_count"]
        if actual != supplied:
            raise ValueError(
                f"sample total for {name!r} ({supplied}) does not match summarize_run ({actual})"
            )
        verified_totals[name] = actual

    return {
        "offered": stats["offered"],
        "sample_totals": verified_totals,
        "metrics": coverage,
    }
