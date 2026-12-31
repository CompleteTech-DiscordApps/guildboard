"""Compare synthetic callback gaps with observed display periods (GB-T12.04.01.T1).

This diagnostic uses only supplied observations. Callback timing cannot
establish physical frame presentation, dropped frames or the cause of a gap.
"""

from __future__ import annotations

import math
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, replace
from itertools import islice, pairwise
from operator import attrgetter
from sys import float_info
from typing import TypeVar

from scripts.verification.t12_frame_stalls import SPANS, FrameObservation, VisibilityInterval


MAX_ROWS = 16_384


@dataclass(frozen=True)
class CadenceInterval:
    """Observed milliseconds per refresh over [start_ms, end_ms) in one clock epoch."""

    start_ms: float
    end_ms: float
    period_ms: float
    epoch: int = 0


_Row = TypeVar("_Row", FrameObservation, VisibilityInterval, CadenceInterval)
_Interval = TypeVar("_Interval", VisibilityInterval, CadenceInterval)


def _bounded(rows: Iterable[_Row], kind: type[_Row]) -> list[_Row]:
    try:
        items = list(islice(rows, MAX_ROWS + 1))
    except TypeError as error:
        raise ValueError(f"expected an iterable of {kind.__name__}") from error
    if len(items) > MAX_ROWS:
        raise ValueError(f"too many {kind.__name__} rows")
    for row in items:
        if not isinstance(row, kind):
            raise ValueError(f"expected {kind.__name__}")
        if type(row.epoch) is not int or row.epoch < 0:
            raise ValueError("epoch must be a nonnegative integer")
        if not isinstance(row, CadenceInterval) and row.span not in SPANS:
            raise ValueError("unknown visibility span")
    return items


def _finite(value: float, field: str) -> None:
    if type(value) not in (int, float) or not -float_info.max <= value <= float_info.max:
        raise ValueError(f"{field} must be finite")


def _value(interval: VisibilityInterval | CadenceInterval) -> str | float:
    return interval.span if isinstance(interval, VisibilityInterval) else interval.period_ms


def _timeline(rows: Iterable[_Interval], kind: type[_Interval]) -> dict[int, list[_Interval]]:
    """Coalesce consistent intervals, keeping changes at touching edges."""
    items = _bounded(rows, kind)
    for item in items:
        _finite(item.start_ms, "start_ms")
        _finite(item.end_ms, "end_ms")
        if item.start_ms >= item.end_ms:
            raise ValueError(f"{kind.__name__} must have positive duration")
        if isinstance(item, CadenceInterval):
            _finite(item.period_ms, "period_ms")
            if item.period_ms <= 0:
                raise ValueError("period_ms must be positive")

    timeline = defaultdict(list)
    for item in sorted(items, key=attrgetter("start_ms")):
        windows = timeline[item.epoch]
        if windows and item.start_ms <= windows[-1].end_ms:
            previous = windows[-1]
            if _value(previous) == _value(item):
                windows[-1] = replace(previous, end_ms=max(previous.end_ms, item.end_ms))
                continue
            if item.start_ms < previous.end_ms:
                raise ValueError(f"contradictory {kind.__name__} overlap")
        windows.append(item)
    return timeline


def _measure(start: float, end: float, timeline: list[CadenceInterval]) -> tuple[float | None, float]:
    """Integrate covered pieces without extrapolating over any hole."""
    first = bisect_right(timeline, start, key=attrgetter("end_ms"))
    cursor = start
    periods = []
    missing = []
    for index in range(first, len(timeline)):
        interval = timeline[index]
        if interval.start_ms >= end:
            break
        if cursor < interval.start_ms:
            missing.append(interval.start_ms - cursor)
            cursor = interval.start_ms
        stop = min(end, interval.end_ms)
        periods.append((stop - cursor) / interval.period_ms)
        cursor = stop
        if cursor == end:
            break
    if cursor < end:
        missing.append(end - cursor)
    if missing:
        return None, math.fsum(missing)
    try:
        total = math.fsum(periods)
    except OverflowError as error:
        raise ValueError("refresh period count out of range") from error
    if not math.isfinite(total) or total <= 0:
        raise ValueError("refresh period count out of range")
    return total, 0.0


def summarize_frame_cadence_shift(
    observations: Iterable[FrameObservation],
    visibility_intervals: Iterable[VisibilityInterval],
    cadence_intervals: Iterable[CadenceInterval],
) -> dict[str, object]:
    """Compare adjacent foreground or picture-in-picture callbacks in input order.

    Each input is bounded to MAX_ROWS. Times must increase within each epoch.
    The entire gap must lie in one continuous matching visibility window.
    A callback on its closing edge can finish a gap, as in t12_frame_stalls.
    Neither hidden callbacks nor clock resets can be bridged.

    Timelines are half-open and may arrive unordered. Within an epoch, overlapping
    observations must agree. A measured gap reports the sum of duration / period
    across its pieces. Even partial absence of cadence puts the whole pair in
    missing_cadence_gaps, with only its uncovered duration in missing_ms.
    """
    frames = _bounded(observations, FrameObservation)
    visibility = _timeline(visibility_intervals, VisibilityInterval)
    cadence = _timeline(cadence_intervals, CadenceInterval)
    last_time: dict[int, float] = {}
    for frame in frames:
        _finite(frame.timestamp_ms, "timestamp_ms")
        if frame.epoch in last_time and frame.timestamp_ms <= last_time[frame.epoch]:
            raise ValueError("callback timestamps must increase within each epoch")
        last_time[frame.epoch] = frame.timestamp_ms

    measured = []
    missing = []
    for left, right in pairwise(frames):
        if left.epoch != right.epoch or left.span != right.span or left.span == "background":
            continue
        start, end = left.timestamp_ms, right.timestamp_ms
        windows = visibility.get(left.epoch, [])
        index = bisect_right(windows, start, key=attrgetter("start_ms")) - 1
        if index < 0 or windows[index].span != left.span or end > windows[index].end_ms:
            continue

        _finite(end - start, "gap_ms")
        gap = {
            "epoch": left.epoch, "span": left.span, "start_ms": start, "end_ms": end,
            "gap_ms": end - start,
        }
        count, missing_ms = _measure(start, end, cadence.get(left.epoch, []))
        if count is None:
            missing.append({**gap, "missing_ms": missing_ms})
        else:
            measured.append({**gap, "refresh_periods": count})

    return {
        "measured_gaps": measured,
        "missing_cadence_gaps": missing,
        "interpretation": "elapsed refresh periods between callbacks only, no physical frame inference",
    }
