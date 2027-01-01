"""Relate synthetic input timestamps to frame callback opportunities for T12.

This reports whether a later callback was observed during continuous
visibility. It does not measure paint latency or Discord/device performance.
"""

from __future__ import annotations

from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import islice
from typing import Iterable

from scripts.verification.t12_frame_stalls import (
    FrameObservation,
    VisibilityInterval,
    _merge_intervals,
    _validate_span_epoch,
    _valid_time,
)


MAX_INPUTS = 16_384
MAX_OBSERVATIONS = 16_384
MAX_INTERVALS = 16_384


@dataclass(frozen=True)
class InputObservation:
    """One synthetic input timestamp in a span and explicit clock epoch."""

    timestamp_ms: float
    span: str
    epoch: int = 0


def _bounded_items(values: Iterable[object], limit: int, name: str) -> list[object]:
    try:
        items = list(islice(iter(values), limit + 1))
    except TypeError as exc:
        raise ValueError(f"{name} must be iterable") from exc
    if len(items) > limit:
        raise ValueError(f"{name} must contain at most {limit} items")
    return items


def _validate_inputs(values: Iterable[InputObservation]) -> list[InputObservation]:
    items = _bounded_items(values, MAX_INPUTS, "inputs")
    for index, item in enumerate(items):
        if not isinstance(item, InputObservation):
            raise ValueError(f"input {index} must be an InputObservation")
        _valid_time(f"input {index} timestamp_ms", item.timestamp_ms)
        _validate_span_epoch(item.span, item.epoch, f"input {index}")
    return items


def _validate_frames(values: Iterable[FrameObservation]) -> list[FrameObservation]:
    items = _bounded_items(values, MAX_OBSERVATIONS, "observations")
    for index, item in enumerate(items):
        if not isinstance(item, FrameObservation):
            raise ValueError(f"observation {index} must be a FrameObservation")
        _valid_time(f"observation {index} timestamp_ms", item.timestamp_ms)
        _validate_span_epoch(item.span, item.epoch, f"observation {index}")
    ordered = sorted(items, key=lambda item: (item.epoch, item.timestamp_ms))
    previous_by_epoch: dict[int, float] = {}
    for item in ordered:
        previous = previous_by_epoch.get(item.epoch)
        if previous is not None and item.timestamp_ms <= previous:
            raise ValueError("observation timestamps must be unique within each epoch")
        previous_by_epoch[item.epoch] = item.timestamp_ms
    return ordered


def _validate_intervals(values: Iterable[VisibilityInterval]) -> list[VisibilityInterval]:
    items = _bounded_items(values, MAX_INTERVALS, "visibility intervals")
    for index, item in enumerate(items):
        if not isinstance(item, VisibilityInterval):
            raise ValueError(f"visibility interval {index} must be a VisibilityInterval")
        _valid_time(f"visibility interval {index} start_ms", item.start_ms)
        _valid_time(f"visibility interval {index} end_ms", item.end_ms)
        _validate_span_epoch(item.span, item.epoch, f"visibility interval {index}")
        if item.start_ms >= item.end_ms:
            raise ValueError(f"visibility interval {index} must have positive duration")
    return items


def match_inputs_to_frames(
    inputs: Iterable[InputObservation],
    observations: Iterable[FrameObservation],
    visibility_intervals: Iterable[VisibilityInterval],
) -> dict[str, object]:
    """Match inputs to the next callback in the same visible span and epoch.

    Inputs and callbacks are sorted into a bounded sweep. Visibility intervals
    that overlap or touch are merged for the same span and epoch. Intervals are
    half-open: a callback at the closing boundary does not count as occurring
    during that visibility interval.

    When an input and callback share a timestamp, their event order is unknown.
    The equal-time callback is therefore not treated as later than the input;
    the input matches a strictly later callback if one exists in the interval,
    otherwise it remains unmatched and is counted as order-ambiguous.
    """
    input_items = _validate_inputs(inputs)
    frame_items = _validate_frames(observations)
    interval_items = _merge_intervals(_validate_intervals(visibility_intervals))

    inputs_by_key: dict[tuple[int, str], list[InputObservation]] = defaultdict(list)
    frames_by_key: dict[tuple[int, str], list[FrameObservation]] = defaultdict(list)
    intervals_by_key: dict[tuple[int, str], list[VisibilityInterval]] = defaultdict(list)
    for item in input_items:
        inputs_by_key[(item.epoch, item.span)].append(item)
    for item in frame_items:
        frames_by_key[(item.epoch, item.span)].append(item)
    for item in interval_items:
        intervals_by_key[(item.epoch, item.span)].append(item)

    for items in inputs_by_key.values():
        items.sort(key=lambda item: item.timestamp_ms)
    for items in frames_by_key.values():
        items.sort(key=lambda item: item.timestamp_ms)

    later_frame_by_epoch: dict[int, list[float]] = defaultdict(list)
    frame_times_by_key: dict[tuple[int, str], set[float]] = defaultdict(set)
    for frame in frame_items:
        later_frame_by_epoch[frame.epoch].append(frame.timestamp_ms)
        frame_times_by_key[(frame.epoch, frame.span)].add(frame.timestamp_ms)
    for times in later_frame_by_epoch.values():
        times.sort()

    matches: list[dict[str, object]] = []
    unmatched = {
        "visibility_cut_short": 0,
        "missing_callback_coverage": 0,
        "equal_timestamp_order_unknown": 0,
    }

    keys = sorted(set(inputs_by_key) | set(intervals_by_key))
    for key in keys:
        epoch, span = key
        key_inputs = inputs_by_key.get(key, [])
        key_frames = frames_by_key.get(key, [])
        key_intervals = intervals_by_key.get(key, [])
        interval_index = 0
        frame_index = 0

        for user_input in key_inputs:
            while (interval_index < len(key_intervals)
                   and key_intervals[interval_index].end_ms <= user_input.timestamp_ms):
                interval_index += 1
            if interval_index >= len(key_intervals):
                unmatched["missing_callback_coverage"] += 1
                continue
            visible = key_intervals[interval_index]
            if not visible.start_ms <= user_input.timestamp_ms < visible.end_ms:
                unmatched["missing_callback_coverage"] += 1
                continue

            while (frame_index < len(key_frames)
                   and key_frames[frame_index].timestamp_ms <= user_input.timestamp_ms):
                frame_index += 1
            if (frame_index < len(key_frames)
                    and key_frames[frame_index].timestamp_ms < visible.end_ms):
                callback = key_frames[frame_index]
                matches.append({
                    "input_timestamp_ms": float(user_input.timestamp_ms),
                    "timestamp_ms": float(callback.timestamp_ms),
                    "span": span,
                    "epoch": epoch,
                    "opportunity_ms": float(callback.timestamp_ms - user_input.timestamp_ms),
                })
                continue

            same_time = user_input.timestamp_ms in frame_times_by_key.get(key, set())
            if same_time:
                unmatched["equal_timestamp_order_unknown"] += 1
                continue

            epoch_times = later_frame_by_epoch.get(epoch, ())
            resumed_index = bisect_left(epoch_times, visible.end_ms)
            resumed_after_transition = resumed_index < len(epoch_times)
            if resumed_after_transition:
                unmatched["visibility_cut_short"] += 1
            else:
                unmatched["missing_callback_coverage"] += 1

    matches.sort(key=lambda item: (int(item["epoch"]), str(item["span"]),
                                   float(item["input_timestamp_ms"])))
    callback_counts = Counter(
        (int(match["epoch"]), str(match["span"]), float(match["timestamp_ms"]))
        for match in matches
    )
    callback_rows = [
        {"timestamp_ms": timestamp, "span": span, "epoch": epoch,
         "input_count": count}
        for (epoch, span, timestamp), count in sorted(callback_counts.items())
    ]
    matched_count = len(matches)
    return {
        "input_count": len(input_items),
        "matched_input_count": matched_count,
        "unmatched_input_count": len(input_items) - matched_count,
        "matches": matches,
        "callback_counts": callback_rows,
        "unmatched": unmatched,
        "interpretation": (
            "observed opportunity for feedback only; no actual paint latency or "
            "Discord performance is measured"
        ),
    }
