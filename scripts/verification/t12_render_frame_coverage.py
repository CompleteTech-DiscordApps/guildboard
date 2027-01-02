"""Summarize synthetic render-frame coverage for GB-T12.04.01 (#412).

Sequence gaps and long observed frame durations are separate measurements.
This module does not infer a refresh rate, browser behavior, or assistive
technology performance.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Literal


Cohort = Literal["desktop", "mobile"]
Visibility = Literal["foreground", "background", "picture_in_picture"]
COHORTS = ("desktop", "mobile")
VISIBILITIES = ("foreground", "background", "picture_in_picture")


@dataclass(frozen=True)
class CaptureStart:
    capture_id: str
    timestamp_ms: float
    sequence: int
    cohort: Cohort
    visibility: Visibility = "foreground"


@dataclass(frozen=True)
class FrameObservation:
    capture_id: str
    sequence: int
    timestamp_ms: float
    duration_ms: float


@dataclass(frozen=True)
class VisibilityTransition:
    capture_id: str
    timestamp_ms: float
    visibility: Visibility


@dataclass(frozen=True)
class CaptureEnd:
    capture_id: str
    timestamp_ms: float
    sequence: int


def _time(name: str, value: object) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")


def _sequence(name: str, value: object) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{name} must be a nonnegative integer")


def _label(name: str, value: object, allowed: tuple[str, ...]) -> None:
    if value not in allowed:
        raise ValueError(f"{name} has an unknown value")


def summarize_frame_coverage(
    starts: Iterable[CaptureStart],
    observations: Iterable[FrameObservation],
    transitions: Iterable[VisibilityTransition],
    ends: Iterable[CaptureEnd],
    *,
    long_frame_threshold_ms: float,
) -> dict[str, object]:
    """Count missing frame sequences and long observed durations per capture.

    Start/end marker sequence numbers bound the expected sequence range. An
    absent end marker leaves trailing coverage unknown. Any missing sequence
    range whose time interval touches or crosses a visibility transition is
    assigned to ``uncertain``. Duplicate observed sequence numbers are counted
    as observations, reported, and make coverage incomplete.
    """
    _time("long_frame_threshold_ms", long_frame_threshold_ms)
    if long_frame_threshold_ms <= 0:
        raise ValueError("long_frame_threshold_ms must be positive")

    start_list, frame_list = list(starts), list(observations)
    transition_list, end_list = list(transitions), list(ends)
    start_by_id: dict[str, CaptureStart] = {}
    end_by_id: dict[str, CaptureEnd] = {}
    frames_by_id: dict[str, list[FrameObservation]] = {}
    transitions_by_id: dict[str, list[VisibilityTransition]] = {}

    for item in start_list:
        if not isinstance(item, CaptureStart):
            raise ValueError("starts must contain CaptureStart values")
        if not isinstance(item.capture_id, str) or not item.capture_id:
            raise ValueError("capture_id must be a nonempty string")
        if item.capture_id in start_by_id:
            raise ValueError("capture start markers must have unique capture_id values")
        _time("capture start timestamp_ms", item.timestamp_ms)
        _sequence("capture start sequence", item.sequence)
        _label("capture cohort", item.cohort, COHORTS)
        _label("capture visibility", item.visibility, VISIBILITIES)
        start_by_id[item.capture_id] = item

    for item in frame_list:
        if not isinstance(item, FrameObservation):
            raise ValueError("observations must contain FrameObservation values")
        _sequence("frame sequence", item.sequence)
        _time("frame timestamp_ms", item.timestamp_ms)
        _time("frame duration_ms", item.duration_ms)
        if item.duration_ms < 0:
            raise ValueError("frame duration_ms must be nonnegative")
        frames_by_id.setdefault(item.capture_id, []).append(item)

    for item in transition_list:
        if not isinstance(item, VisibilityTransition):
            raise ValueError("transitions must contain VisibilityTransition values")
        _time("transition timestamp_ms", item.timestamp_ms)
        _label("transition visibility", item.visibility, VISIBILITIES)
        transitions_by_id.setdefault(item.capture_id, []).append(item)

    for item in end_list:
        if not isinstance(item, CaptureEnd):
            raise ValueError("ends must contain CaptureEnd values")
        if item.capture_id in end_by_id:
            raise ValueError("capture end markers must have unique capture_id values")
        _time("capture end timestamp_ms", item.timestamp_ms)
        _sequence("capture end sequence", item.sequence)
        end_by_id[item.capture_id] = item

    unknown_ids = (set(frames_by_id) | set(transitions_by_id) | set(end_by_id)) - set(start_by_id)
    if unknown_ids:
        raise ValueError("every event must belong to a capture with a start marker")
    if set(end_by_id) - set(start_by_id):
        raise ValueError("every end marker must belong to a started capture")

    result: dict[str, object] = {
        "captures": [],
        "cohorts": {
            cohort: {"observed_duration_count": 0, "long_frame_count": 0,
                     "missing_leading": 0, "missing_interior": 0, "missing_trailing": 0}
            for cohort in COHORTS
        },
        "uncertain_gaps": {"missing_sequence_count": 0, "gap_count": 0},
    }
    capture_results = result["captures"]
    assert isinstance(capture_results, list)

    for capture_id, start in start_by_id.items():
        frames = sorted(frames_by_id.get(capture_id, []), key=lambda f: (f.sequence, f.timestamp_ms))
        transitions_for_capture = sorted(
            transitions_by_id.get(capture_id, []), key=lambda t: t.timestamp_ms
        )
        end = end_by_id.get(capture_id)
        if end is not None and (end.timestamp_ms < start.timestamp_ms or end.sequence <= start.sequence):
            raise ValueError("capture end marker must follow its start marker")
        if any(f.timestamp_ms < start.timestamp_ms for f in frames):
            raise ValueError("frame timestamp_ms precedes capture start")
        if end is not None and any(f.timestamp_ms > end.timestamp_ms for f in frames):
            raise ValueError("frame timestamp_ms follows capture end")
        if any(t.timestamp_ms < start.timestamp_ms for t in transitions_for_capture):
            raise ValueError("transition timestamp_ms precedes capture start")
        if end is not None and any(t.timestamp_ms > end.timestamp_ms for t in transitions_for_capture):
            raise ValueError("transition timestamp_ms follows capture end")
        if any(a.timestamp_ms > b.timestamp_ms for a, b in zip(transitions_for_capture, transitions_for_capture[1:])):
            raise ValueError("visibility transitions must be chronological")

        duplicates = sorted({f.sequence for f in frames if sum(g.sequence == f.sequence for g in frames) > 1})
        if any(f.sequence <= start.sequence for f in frames):
            raise ValueError("frame sequence must follow capture start sequence")
        if end is not None and any(f.sequence >= end.sequence for f in frames):
            raise ValueError("frame sequence must precede capture end sequence")
        frames_by_sequence: dict[int, list[FrameObservation]] = {}
        for frame in frames:
            frames_by_sequence.setdefault(frame.sequence, []).append(frame)
        ordered_sequences = sorted(frames_by_sequence)
        if any(
            max(f.timestamp_ms for f in frames_by_sequence[left])
            > min(f.timestamp_ms for f in frames_by_sequence[right])
            for left, right in zip(ordered_sequences, ordered_sequences[1:])
        ):
            raise ValueError("frame timestamps must not go backwards by sequence")

        cohort = result["cohorts"][start.cohort]
        assert isinstance(cohort, dict)

        gaps: list[dict[str, object]] = []
        by_sequence = frames_by_sequence
        if by_sequence:
            sorted_sequences = sorted(by_sequence)
            first, last = sorted_sequences[0], sorted_sequences[-1]
            if first > start.sequence + 1:
                gaps.append({"kind": "leading", "first_missing": start.sequence + 1,
                             "last_missing": first - 1, "count": first - start.sequence - 1,
                             "start_ms": start.timestamp_ms, "end_ms": min(f.timestamp_ms for f in by_sequence[first])})
            for left, right in zip(sorted_sequences, sorted_sequences[1:]):
                if right > left + 1:
                    gaps.append({"kind": "interior", "first_missing": left + 1,
                                 "last_missing": right - 1, "count": right - left - 1,
                                 "start_ms": max(f.timestamp_ms for f in by_sequence[left]),
                                 "end_ms": min(f.timestamp_ms for f in by_sequence[right])})
            if end is not None and last < end.sequence - 1:
                gaps.append({"kind": "trailing", "first_missing": last + 1,
                             "last_missing": end.sequence - 1, "count": end.sequence - last - 1,
                             "start_ms": max(f.timestamp_ms for f in by_sequence[last]), "end_ms": end.timestamp_ms})
        elif end is not None and end.sequence > start.sequence + 1:
            gaps.append({"kind": "leading", "first_missing": start.sequence + 1,
                         "last_missing": end.sequence - 1, "count": end.sequence - start.sequence - 1,
                         "start_ms": start.timestamp_ms, "end_ms": end.timestamp_ms})

        for gap in gaps:
            transition_crossed = any(
                float(gap["start_ms"]) <= transition.timestamp_ms <= float(gap["end_ms"])
                for transition in transitions_for_capture
            )
            if transition_crossed:
                uncertain = result["uncertain_gaps"]
                assert isinstance(uncertain, dict)
                uncertain["missing_sequence_count"] += int(gap["count"])
                uncertain["gap_count"] += 1
                gap["attribution"] = "uncertain"
            else:
                key = f"missing_{gap['kind']}"
                cohort[key] += int(gap["count"])
                gap["attribution"] = start.cohort

        # Evaluate observed durations only after sequence coverage has been
        # classified, while retaining every observed sample in the count.
        cohort["observed_duration_count"] += len(frames)
        cohort["long_frame_count"] += sum(f.duration_ms > long_frame_threshold_ms for f in frames)

        visibility_intervals: list[dict[str, object]] = []
        interval_start = start.timestamp_ms
        visibility = start.visibility
        for transition in transitions_for_capture:
            visibility_intervals.append({
                "start_ms": interval_start,
                "end_ms": transition.timestamp_ms,
                "visibility": visibility,
            })
            interval_start = transition.timestamp_ms
            visibility = transition.visibility
        if end is not None:
            visibility_intervals.append({
                "start_ms": interval_start,
                "end_ms": end.timestamp_ms,
                "visibility": visibility,
            })

        incomplete = end is None or bool(duplicates) or bool(gaps)
        if end is None:
            coverage = "missing_end_marker"
        elif duplicates:
            coverage = "duplicate_sequence_numbers"
        elif gaps:
            coverage = "sequence_gaps"
        else:
            coverage = "complete"
        capture_results.append({
            "capture_id": capture_id,
            "cohort": start.cohort,
            "observed_duration_count": len(frames),
            "long_frame_count": sum(f.duration_ms > long_frame_threshold_ms for f in frames),
            "duplicate_sequence_numbers": duplicates,
            "visibility_intervals": visibility_intervals,
            "gaps": gaps,
            "coverage": coverage,
            "incomplete_coverage": incomplete,
        })

    result["interpretation"] = (
        "sequence coverage and observed durations only; no refresh rate, browser, "
        "rendering cause, or assistive technology performance is inferred"
    )
    return result
