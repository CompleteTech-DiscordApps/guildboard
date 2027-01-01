"""Associate steady synthetic load outcomes with in-service concurrency.

Concurrency is observational context at offer time. It does not identify a
bottleneck or apply a capacity/acceptance threshold.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
import math
from typing import Any

from scripts.verification.t12_load_statistics import OUTCOMES, Observation


MAX_ROWS = 1_000_000


@dataclass(frozen=True)
class ConcurrencyBand:
    """One caller-named half-open concurrency range [minimum, maximum)."""

    name: str
    minimum: int
    maximum: int | None


def _clock(label: str, value: datetime) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{label} must be a timezone-aware datetime")


def _validate_bands(bands: Sequence[ConcurrencyBand]) -> tuple[ConcurrencyBand, ...]:
    if type(bands) not in (tuple, list) or not bands:
        raise ValueError("bands must be a nonempty list or tuple")
    result = tuple(bands)
    names: set[str] = set()
    next_minimum = 0
    for index, band in enumerate(result):
        if type(band) is not ConcurrencyBand:
            raise ValueError(f"band {index} must be a ConcurrencyBand")
        if type(band.name) is not str or not band.name or band.name in names:
            raise ValueError(f"band {index} name must be nonempty and unique")
        if type(band.minimum) is not int or band.minimum != next_minimum:
            raise ValueError("bands must form a contiguous partition starting at zero")
        if band.maximum is not None and (
            type(band.maximum) is not int or band.maximum <= band.minimum
        ):
            raise ValueError(f"band {index} maximum must exceed its minimum")
        if index == len(result) - 1:
            if band.maximum is not None:
                raise ValueError("last band must have no maximum")
        elif band.maximum is None:
            raise ValueError("only the last band may have no maximum")
        names.add(band.name)
        if band.maximum is not None:
            next_minimum = band.maximum
    return result


def _band_for(bands: tuple[ConcurrencyBand, ...], concurrency: int) -> ConcurrencyBand:
    # The band list is caller-sized and validated as a partition; binary search
    # keeps the per-offer lookup bounded when callers provide many bands.
    low, high = 0, len(bands)
    while low < high:
        middle = (low + high) // 2
        band = bands[middle]
        if concurrency < band.minimum:
            high = middle
        elif band.maximum is not None and concurrency >= band.maximum:
            low = middle + 1
        else:
            return band
    raise AssertionError("validated bands must cover every nonnegative concurrency")


def summarize_concurrency_outcomes(
    observations: Sequence[Observation],
    *,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
    bands: Sequence[ConcurrencyBand],
) -> dict[str, Any]:
    """Group steady offers by concurrency already in service at offer time.

    Completions at an offer timestamp retire first. All offers with the same
    timestamp are then evaluated as one cohort. Starts at that timestamp are
    applied after the cohort, so row order cannot change an offer's band.
    Service intervals are half-open, [started_at, completed_at); open attempts
    remain active through the observed run. Warmup starts still in service at
    the steady boundary count as visible carry-in and affect subsequent bands.
    """
    for label, value in (("run_started_at", run_started_at),
                         ("warmup_ended_at", warmup_ended_at),
                         ("run_ended_at", run_ended_at)):
        _clock(label, value)
    if not run_started_at <= warmup_ended_at <= run_ended_at:
        raise ValueError("run timestamps must satisfy start <= warmup end <= run end")
    if type(observations) not in (list, tuple) or len(observations) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")
    chosen_bands = _validate_bands(bands)

    metric_names: set[str] = set()
    arrivals: dict[datetime, list[Observation]] = defaultdict(list)
    starts: dict[datetime, int] = defaultdict(int)
    completions: dict[datetime, int] = defaultdict(int)
    warmup_carry_in = 0
    for index, item in enumerate(observations):
        if type(item) is not Observation:
            raise ValueError(f"observation {index} must be an Observation")
        for label, stamp in (("offered_at", item.offered_at),
                             ("started_at", item.started_at),
                             ("completed_at", item.completed_at)):
            if stamp is not None:
                _clock(f"observation {index} {label}", stamp)
        if not run_started_at <= item.offered_at <= run_ended_at:
            raise ValueError(f"observation {index} offered_at is outside the run")
        if item.started_at is not None and not item.offered_at <= item.started_at <= run_ended_at:
            raise ValueError(f"observation {index} started_at is out of order")
        if item.completed_at is not None and (
            item.started_at is None or not item.started_at <= item.completed_at <= run_ended_at
        ):
            raise ValueError(f"observation {index} completed_at is out of order")
        if item.outcome is not None and (type(item.outcome) is not str or item.outcome not in OUTCOMES):
            raise ValueError(f"observation {index} has an unknown outcome")
        if not isinstance(item.metrics_ms, Mapping):
            raise ValueError(f"observation {index} metrics_ms must be a mapping")
        for metric, value in item.metrics_ms.items():
            if type(metric) is not str or not metric:
                raise ValueError(f"observation {index} metric names must be nonempty strings")
            if value is not None and (
                isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0
                or (isinstance(value, float) and not math.isfinite(value))
            ):
                raise ValueError(f"observation {index} metric {metric!r} must be finite and nonnegative")
        if item.offered_at >= warmup_ended_at:
            arrivals[item.offered_at].append(item)
            metric_names.update(item.metrics_ms)
        if item.started_at is not None:
            if item.started_at < warmup_ended_at and (
                item.completed_at is None or item.completed_at > warmup_ended_at
            ):
                warmup_carry_in += 1
            if item.completed_at is None or item.completed_at > item.started_at:
                starts[item.started_at] += 1
                if item.completed_at is not None:
                    completions[item.completed_at] += 1

    by_band: dict[str, dict[str, Any]] = {}
    for band in chosen_bands:
        by_band[band.name] = {
            "minimum_concurrency": band.minimum,
            "maximum_concurrency_exclusive": band.maximum,
            "offers": 0,
            "never_started": 0,
            "outcomes": {outcome: 0 for outcome in sorted(OUTCOMES)} | {"missing": 0},
            "metrics": {name: {"sample_count": 0, "missing_count": 0}
                        for name in sorted(metric_names)},
        }

    active = 0
    for timestamp in sorted(set(arrivals) | set(starts) | set(completions)):
        active -= completions.get(timestamp, 0)
        for item in arrivals.get(timestamp, ()):
            band = _band_for(chosen_bands, active)
            group = by_band[band.name]
            group["offers"] += 1
            group["never_started"] += item.started_at is None
            group["outcomes"][item.outcome if item.outcome is not None else "missing"] += 1
            for name in metric_names:
                value = item.metrics_ms.get(name)
                if value is None:
                    group["metrics"][name]["missing_count"] += 1
                else:
                    group["metrics"][name]["sample_count"] += 1
        active += starts.get(timestamp, 0)

    steady_offers = sum(len(group) for group in arrivals.values())
    banded_offers = sum(group["offers"] for group in by_band.values())
    return {
        "evidence_class": "fixture",
        "causation_inferred": False,
        "acceptance_threshold_applied": False,
        "steady_offers": steady_offers,
        "banded_offers": banded_offers,
        "unbanded_offers": steady_offers - banded_offers,
        "never_started": sum(group["never_started"] for group in by_band.values()),
        "warmup_carry_in": warmup_carry_in,
        "bands": by_band,
    }
