"""Summarize synthetic frame callback continuity for GB-T12.04.01.T1 (#413).

The result describes observation gaps only. It cannot identify why a callback
stream paused or make claims about rendering or physical device performance.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Literal


Span = Literal["foreground", "background", "picture_in_picture"]
SPANS = ("foreground", "background", "picture_in_picture")


@dataclass(frozen=True)
class FrameObservation:
    """One callback timestamp in milliseconds within an explicit clock epoch."""

    timestamp_ms: float
    span: Span
    epoch: int = 0


@dataclass(frozen=True)
class VisibilityInterval:
    """A half-open interval during which a span is expected to be observable."""

    start_ms: float
    end_ms: float
    span: Span
    epoch: int = 0


def _valid_time(name: str, value: float) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite timestamp")


def _validate_span_epoch(span: object, epoch: object, label: str) -> None:
    if span not in SPANS:
        raise ValueError(f"{label} has an unknown visibility span")
    if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch < 0:
        raise ValueError(f"{label} epoch must be a nonnegative integer")


def _merge_intervals(intervals: list[VisibilityInterval]) -> list[VisibilityInterval]:
    """Merge overlapping or exactly adjacent intervals of the same span/epoch."""
    ordered = sorted(intervals, key=lambda item: (item.epoch, item.span, item.start_ms, item.end_ms))
    merged: list[VisibilityInterval] = []
    for interval in ordered:
        if (
            merged
            and merged[-1].epoch == interval.epoch
            and merged[-1].span == interval.span
            and interval.start_ms <= merged[-1].end_ms
        ):
            previous = merged[-1]
            merged[-1] = VisibilityInterval(
                previous.start_ms, max(previous.end_ms, interval.end_ms), previous.span, previous.epoch
            )
        else:
            merged.append(interval)
    return merged


def summarize_frame_continuity(
    observations: Iterable[FrameObservation],
    visibility_intervals: Iterable[VisibilityInterval],
    *,
    expected_cadence_ms: float,
) -> dict[str, object]:
    """Report internal callback gaps, stalls and uncovered visibility edges.

    A gap is an internal pair of callbacks in the same merged visibility
    interval, span and clock epoch. A stall is the portion of that gap beyond
    one expected cadence. Edge coverage is reported separately and is not
    counted as an internal stall. Epoch changes represent clock resets; no gap
    is calculated across them. All intervals use half-open ``[start, end)``
    bounds, while a callback exactly at the end can cover the closing edge.
    """
    _valid_time("expected_cadence_ms", expected_cadence_ms)
    if expected_cadence_ms <= 0:
        raise ValueError("expected_cadence_ms must be positive")

    frames = list(observations)
    intervals = list(visibility_intervals)
    previous_by_epoch: dict[int, float] = {}
    for index, frame in enumerate(frames):
        if not isinstance(frame, FrameObservation):
            raise ValueError(f"observation {index} must be a FrameObservation")
        _valid_time(f"observation {index} timestamp_ms", frame.timestamp_ms)
        _validate_span_epoch(frame.span, frame.epoch, f"observation {index}")
        previous = previous_by_epoch.get(frame.epoch)
        if previous is not None and frame.timestamp_ms <= previous:
            raise ValueError(f"observation {index} timestamp_ms must increase within its epoch")
        previous_by_epoch[frame.epoch] = frame.timestamp_ms

    for index, interval in enumerate(intervals):
        if not isinstance(interval, VisibilityInterval):
            raise ValueError(f"visibility interval {index} must be a VisibilityInterval")
        _valid_time(f"visibility interval {index} start_ms", interval.start_ms)
        _valid_time(f"visibility interval {index} end_ms", interval.end_ms)
        _validate_span_epoch(interval.span, interval.epoch, f"visibility interval {index}")
        if interval.start_ms >= interval.end_ms:
            raise ValueError(f"visibility interval {index} must have positive duration")

    spans: dict[str, dict[str, object]] = {
        span: {"longest_gap_ms": 0.0, "stall_count": 0, "stall_duration_ms": 0.0,
               "uncovered_edges": []}
        for span in SPANS
    }
    for interval in _merge_intervals(intervals):
        samples = [
            frame.timestamp_ms for frame in frames
            if frame.epoch == interval.epoch and frame.span == interval.span
            and interval.start_ms <= frame.timestamp_ms <= interval.end_ms
        ]
        edges = spans[interval.span]["uncovered_edges"]
        assert isinstance(edges, list)
        start_gap = samples[0] - interval.start_ms if samples else interval.end_ms - interval.start_ms
        end_gap = interval.end_ms - samples[-1] if samples else interval.end_ms - interval.start_ms
        edges.append({
            "epoch": interval.epoch,
            "interval_start_ms": interval.start_ms,
            "interval_end_ms": interval.end_ms,
            "start_ms": start_gap,
            "end_ms": end_gap,
        })
        for left, right in zip(samples, samples[1:]):
            gap = right - left
            span_result = spans[interval.span]
            span_result["longest_gap_ms"] = max(float(span_result["longest_gap_ms"]), gap)
            if gap > expected_cadence_ms:
                span_result["stall_count"] = int(span_result["stall_count"]) + 1
                span_result["stall_duration_ms"] = (
                    float(span_result["stall_duration_ms"]) + gap - expected_cadence_ms
                )

    return {
        "expected_cadence_ms": float(expected_cadence_ms),
        "spans": spans,
        "interpretation": "callback observation gaps only; cause and device performance are not inferred",
    }
