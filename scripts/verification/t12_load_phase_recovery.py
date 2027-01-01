"""Observe recovery in a supplied synthetic load trace (GB-T11.02.02.T1).

This is fixture evidence for GB-T12.04.01.V1. It generates no workload and
makes no capacity, sizing or platform acceptance decision.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from typing import Any, Sequence

from scripts.verification.t12_load_statistics import OUTCOMES, Observation


MAX_ROWS = 1_000_000
MAX_WINDOWS = 100_000
FAILURES = sorted(OUTCOMES - {"success"})


def _utc(stamp: datetime) -> datetime:
    if not isinstance(stamp, datetime) or stamp.tzinfo is None or stamp.utcoffset() is None:
        raise ValueError("timestamps must be timezone-aware datetimes")
    return stamp.astimezone(timezone.utc)


def _covered(intervals: Sequence[tuple[datetime, datetime]], start: datetime, end: datetime) -> bool:
    if not isinstance(intervals, (list, tuple)) or len(intervals) > MAX_ROWS:
        raise ValueError("coverage must be a bounded list or tuple")
    spans = []
    for span in intervals:
        if not isinstance(span, (list, tuple)) or len(span) != 2:
            raise ValueError("expected a pair of coverage boundaries")
        left, right = map(_utc, span)
        if left >= right:
            raise ValueError("coverage intervals must have positive duration")
        spans.append((left, right))

    through = start
    for left, right in sorted(spans):
        if left > through:
            break
        through = max(through, right)
    return through >= end


def _events(rows: Sequence[Observation], cutoff: datetime) -> list[tuple[datetime, str]]:
    if not isinstance(rows, (list, tuple)) or len(rows) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")
    events = []
    for row in rows:
        if not isinstance(row, Observation):
            raise ValueError("expected an Observation")
        offered = _utc(row.offered_at)
        if offered > cutoff:
            raise ValueError("offer after observation cutoff")
        if row.outcome is not None and (
            not isinstance(row.outcome, str) or row.outcome not in OUTCOMES
        ):
            raise ValueError("unknown outcome")
        events.append((offered, "offered"))
        started = _utc(row.started_at) if row.started_at is not None else None
        if started is not None:
            if not offered <= started <= cutoff:
                raise ValueError("start outside offer-to-cutoff interval")
            events.append((started, "started"))
        if row.completed_at is not None:
            completed = _utc(row.completed_at)
            if started is None or not started <= completed <= cutoff:
                raise ValueError("completion requires a preceding start and cannot exceed cutoff")
            events.append((completed, row.outcome or "unclassified"))
        elif row.outcome == "success":
            raise ValueError("success requires a completion")
    events.sort(reverse=True)
    return events


def _totals(counts: Counter[str]) -> dict[str, Any]:
    failures = {key: counts[key] for key in FAILURES if counts[key]}
    return {
        "offered": counts["offered"],
        "started": counts["started"],
        "completed": counts["success"] + sum(failures.values()) + counts["unclassified"],
        "successful": counts["success"],
        "failures": failures,
        "unclassified": counts["unclassified"],
    }


def _active_baseline(
    events: list[tuple[datetime, str]], start: datetime, end: datetime, window: timedelta
) -> bool:
    full = (end - start) // window
    if full < 2:
        return False
    boundary = start + full * window
    for required in ("offered", "success"):
        active = {
            (stamp - start) // window for stamp, kind in events
            if kind == required and start <= stamp < boundary
        }
        if len(active) < full:
            return False
    return True


class _Timeline:
    """Consume disjoint intervals in order, carrying both queues across gaps."""

    def __init__(self, events: list[tuple[datetime, str]]):
        self.events = events
        self.waiting = self.running = 0

    def measure(self, left: datetime, right: datetime) -> dict[str, Any]:
        counts = Counter()
        peak = 0
        previous = left
        while self.events and self.events[-1][0] < right:
            stamp, kind = self.events.pop()
            # Only sample positive spans. All changes at a tied timestamp
            # (including at the left boundary) take effect together.
            if stamp > previous:
                peak = max(peak, self.waiting + self.running)
                previous = stamp
            if kind == "offered":
                self.waiting += 1
            elif kind == "started":
                self.waiting -= 1
                self.running += 1
            else:
                self.running -= 1
            if stamp >= left:
                counts[kind] += 1

        backlog = self.waiting + self.running
        seconds = (right - left).total_seconds()
        return {
            "start": left, "end": right,
            **_totals(counts),
            "offers_per_second": counts["offered"] / seconds,
            "throughput_per_second": counts["success"] / seconds,
            "waiting": self.waiting, "running": self.running,
            "backlog": backlog, "peak_backlog": max(peak, backlog),
        }


def summarize_phase_recovery(
    observations: Sequence[Observation],
    *,
    baseline_started_at: datetime,
    baseline_ended_at: datetime,
    burst_started_at: datetime,
    burst_ended_at: datetime,
    observation_cutoff_at: datetime,
    coverage: Sequence[tuple[datetime, datetime]],
    tolerance: float,
    hold_duration: timedelta,
    window: timedelta = timedelta(seconds=1),
    next_burst_started_at: datetime | None = None,
) -> dict[str, Any]:
    """Find the first confirmed hold after one declared burst.

    Supply capture intervals with known initial outstanding work. They must
    cover the baseline through the earlier of the cutoff and next burst.
    Intervals are half-open. Counts follow each event's own time. The trace
    totals also include any partial tail and events at the exact cutoff.
    Backlog includes waiting and running work until terminal completion.
    Only explicitly successful completions contribute to throughput.

    Require offers in the declared burst and at least two full baseline
    windows, each with demand and success.
    Compare every full window from burst end with the baseline interval's
    mean offer and success rates (floors) and peak backlog (ceiling). Apply
    the same fractional tolerance in [0, 1) to all three, inclusively.
    A miss resets the hold. A full window without offers or the next burst
    ends the comparison. A partial final window cannot confirm recovery.
    Recovery time is measured from burst end to the first qualifying window
    of the hold. Confirmation occurs at the end of its last full window.
    """
    start, end, burst, resume, cutoff = map(_utc, (
        baseline_started_at, baseline_ended_at, burst_started_at, burst_ended_at,
        observation_cutoff_at,
    ))
    if not start < end <= burst < resume:
        raise ValueError("expected a positive baseline before a positive burst")
    if type(tolerance) not in (int, float) or not 0 <= tolerance < 1:
        raise ValueError("tolerance must be a fraction in [0, 1)")
    for duration in (window, hold_duration):
        if not isinstance(duration, timedelta) or duration <= timedelta(0):
            raise ValueError("window and hold_duration must be positive timedeltas")

    stop = cutoff
    if next_burst_started_at is not None:
        following = _utc(next_burst_started_at)
        if following < burst:
            raise ValueError("next burst cannot start before the declared burst")
        stop = min(stop, following)
    count = max(0, (stop - resume) // window)
    if count > MAX_WINDOWS:
        raise ValueError("too many recovery windows")

    covered = _covered(coverage, start, stop)
    events = _events(observations, cutoff)
    trace = _totals(Counter(kind for _, kind in events))
    baseline_active = cutoff >= end and _active_baseline(events, start, end, window)
    if trace["unclassified"] and any(
        start <= stamp < stop and kind == "unclassified" for stamp, kind in events
    ):
        covered = False

    timeline = _Timeline(events)
    baseline = timeline.measure(start, min(end, cutoff)) if cutoff > start else None
    burst_summary = timeline.measure(burst, min(resume, stop)) if stop > burst else None
    windows = [
        timeline.measure(resume + i * window, resume + (i + 1) * window)
        for i in range(count)
    ]

    result = {
        "evidence_class": "fixture", "trace": trace,
        "baseline": baseline, "burst": burst_summary, "windows": windows,
        "status": "unobserved", "recovered_at": None, "confirmed_at": None,
        "recovery_seconds": None, "reason": None,
    }
    if not covered:
        return {**result, "reason": "incomplete_coverage"}
    if baseline is None or not baseline_active:
        return {**result, "reason": "insufficient_baseline"}
    if burst_summary is None or stop < resume:
        return {**result, "reason": "next_burst" if stop < cutoff else "trace_ended"}
    if not burst_summary["offered"]:
        return {**result, "reason": "no_burst_offers"}

    # Compare integer counts over exact durations, even at a decimal boundary.
    margin = Fraction(str(tolerance))
    unit = timedelta.resolution
    scale = (1 - margin) * Fraction(window // unit, (end - start) // unit)
    min_offered = baseline["offered"] * scale
    min_successful = baseline["successful"] * scale
    max_backlog = baseline["peak_backlog"] * (1 + margin)
    held = timedelta(0)
    for sample in windows:
        if not sample["offered"]:
            return {**result, "reason": "demand_stopped"}
        if (
            sample["offered"] < min_offered
            or sample["successful"] < min_successful
            or sample["peak_backlog"] > max_backlog
        ):
            held = timedelta(0)
            continue
        held += window
        if held >= hold_duration:
            recovered = sample["end"] - held
            return {
                **result, "status": "observed", "recovered_at": recovered,
                "confirmed_at": sample["end"],
                "recovery_seconds": (recovered - resume).total_seconds(),
            }

    if stop < cutoff:
        return {**result, "reason": "next_burst"}
    return {**result, "reason": "trace_ended" if count * window < hold_duration else "hold_not_met"}
