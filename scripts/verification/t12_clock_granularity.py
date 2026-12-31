"""Bound nearest-rank latency statistics under timestamp quantization.

Inputs are synthetic timestamp observations in milliseconds. A timestamp
captured at resolution ``r`` represents the closed interval centered on the
reported value with radius ``r / 2``. The helper intersects duration bounds
with the physical constraint that an end cannot precede its start.

The result describes measurement uncertainty only; it makes no synchronization
claim and does not make or imply a budget decision.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import MAX_EMAX, MIN_EMIN, Decimal, InvalidOperation, localcontext
from typing import Iterable


@dataclass(frozen=True)
class DurationRecord:
    """One measured duration and the capture resolution of each endpoint."""

    sample_id: str
    start_ms: Decimal | int | str
    end_ms: Decimal | int | str
    start_resolution_ms: Decimal | int | str
    end_resolution_ms: Decimal | int | str


def _decimal(value: object, field: str) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (Decimal, int, str)):
        raise ValueError(f"{field} must be a finite decimal value")
    try:
        result = value if isinstance(value, Decimal) else Decimal(value)
    except (InvalidOperation, ValueError):
        raise ValueError(f"{field} must be a finite decimal value") from None
    if not result.is_finite():
        raise ValueError(f"{field} must be a finite decimal value")
    return result


def _rank(values: list[Decimal], percentile: int) -> Decimal:
    ordered = sorted(values)
    return ordered[math.ceil(percentile * len(ordered) / 100) - 1]


def _as_text(value: Decimal) -> str:
    # Fixed-point output avoids exponent spelling changes in generated evidence.
    return format(value, "f")


def _endpoint_precision(values: tuple[Decimal, ...]) -> int:
    """Size an exact finite-decimal calculation for timestamp endpoints."""
    lowest_exponent = min(value.as_tuple().exponent for value in values) - 1
    highest_adjusted = max((value.adjusted() for value in values if value), default=0)
    # One guard digit covers addition carry; division by two can add one
    # fractional place, included in lowest_exponent above.
    return max(1, highest_adjusted - lowest_exponent + 2)


def summarize_run(
    records: Iterable[DurationRecord], *, budget_ms: Decimal | int | str | None = None
) -> dict[str, object]:
    """Return feasible duration and nearest-rank p95/p99 intervals for a run.

    The nearest-rank bounds are calculated from per-sample lower and upper
    duration endpoints. Results are sorted by sample ID, independent of input
    order. Diagnostics identify fields or record indices and never echo values.
    """

    normalized: list[tuple[str, Decimal, Decimal, Decimal, Decimal]] = []
    seen: set[str] = set()
    try:
        supplied = list(records)
    except TypeError:
        raise ValueError("records must be iterable") from None

    for index, record in enumerate(supplied):
        if not isinstance(record, DurationRecord):
            raise ValueError(f"record {index} must be a DurationRecord")
        sample_id = record.sample_id
        if not isinstance(sample_id, str) or not sample_id.strip():
            raise ValueError(f"record {index} sample_id must be a nonempty string")
        if sample_id in seen:
            raise ValueError("sample IDs must be unique")
        seen.add(sample_id)
        start = _decimal(record.start_ms, f"record {index} start_ms")
        end = _decimal(record.end_ms, f"record {index} end_ms")
        start_resolution = _decimal(record.start_resolution_ms, f"record {index} start_resolution_ms")
        end_resolution = _decimal(record.end_resolution_ms, f"record {index} end_resolution_ms")
        if start_resolution < 0 or end_resolution < 0:
            raise ValueError(f"record {index} resolutions must be nonnegative")

        with localcontext() as context:
            context.prec = _endpoint_precision(
                (start, end, start_resolution, end_resolution)
            )
            context.Emax = MAX_EMAX
            context.Emin = MIN_EMIN
            start_low = start - start_resolution / 2
            start_high = start + start_resolution / 2
            end_low = end - end_resolution / 2
            end_high = end + end_resolution / 2
            lower = max(Decimal(0), end_low - start_high)
            upper = end_high - start_low
        if upper < 0:
            raise ValueError(f"record {index} has impossible timestamp ordering")
        normalized.append((sample_id, start, end, lower, upper))

    if not normalized:
        raise ValueError("at least one duration record is required")

    normalized.sort(key=lambda item: item[0])
    lower_values = [item[3] for item in normalized]
    upper_values = [item[4] for item in normalized]
    budget = None if budget_ms is None else _decimal(budget_ms, "budget_ms")
    if budget is not None and budget < 0:
        raise ValueError("budget_ms must be nonnegative")

    percentiles: dict[str, object] = {}
    for percentile in (95, 99):
        low = _rank(lower_values, percentile)
        high = _rank(upper_values, percentile)
        percentiles[f"p{percentile}_ms"] = {
            "lower": _as_text(low),
            "upper": _as_text(high),
            "budget_within_uncertainty": (
                None if budget is None else low <= budget <= high
            ),
        }

    return {
        "sample_count": len(normalized),
        "samples": [
            {"sample_id": sample_id, "duration_ms": {
                "lower": _as_text(lower), "upper": _as_text(upper)
            }}
            for sample_id, _start, _end, lower, upper in normalized
        ],
        "percentiles": percentiles,
    }
