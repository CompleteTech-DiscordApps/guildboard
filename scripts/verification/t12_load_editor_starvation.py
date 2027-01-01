"""Offline synthetic editor completion gaps for GB-T12.04.01.V1.

Board progress can hide a stalled editor. Generator finishes include failures.
Neither summary supplies success events or defines activity for this observer.
"""

from __future__ import annotations

from bisect import bisect_right
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from itertools import groupby
from operator import attrgetter, itemgetter
from typing import Any

from scripts.verification.t12_load_statistics import OUTCOMES, Observation
from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000
MAX_INTERVALS = 100_000
_MAX_OUTCOME_LENGTH = max(map(len, OUTCOMES))
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
_MICROSECOND = timedelta(microseconds=1)
_Editor = tuple[int, int, int]


@dataclass(frozen=True)
class ActiveInterval:
    """One scoped editor's explicit activity on the observation clock."""

    guild_index: int
    board_index: int
    editor_index: int
    started_at: datetime
    ended_at: datetime


@dataclass
class _Window:
    start: int
    end: int
    # UTC microseconds, change in pending offers, change in running attempts, success.
    events: list[tuple[int, int, int, bool]] = field(default_factory=list)


def _time(stamp: datetime) -> int:
    if not isinstance(stamp, datetime) or stamp.utcoffset() is None:
        raise ValueError("expected a timezone-aware timestamp")
    return (stamp - _EPOCH) // _MICROSECOND


def _number(value: int) -> int:
    if type(value) is not int or not 0 <= value < 2**63:
        raise ValueError("expected a nonnegative synthetic integer below 2**63")
    return value


def _editor(item: ActiveInterval | Offer) -> _Editor:
    return _number(item.guild_index), _number(item.board_index), _number(item.editor_index)


def _windows(intervals: Sequence[ActiveInterval]) -> dict[_Editor, list[_Window]]:
    grouped = defaultdict(list)
    for interval in intervals:
        if not isinstance(interval, ActiveInterval):
            raise ValueError("expected an ActiveInterval")
        start, end = _time(interval.started_at), _time(interval.ended_at)
        if start >= end:
            raise ValueError("activity must have positive duration")
        grouped[_editor(interval)].append((start, end))

    result = {}
    for scope, spans in grouped.items():
        windows: list[_Window] = []
        for start, end in sorted(spans):
            if windows and start < windows[-1].end:
                raise ValueError("overlapping activity for one editor")
            if windows and start == windows[-1].end:
                windows[-1].end = end
            else:
                windows.append(_Window(start, end))
        result[scope] = windows
    return result


def _record(
    item: Observation,
    windows: list[_Window],
    counts: Counter[str],
    failures: Counter[str],
    untimed: Counter[str],
) -> None:
    offered = _time(item.offered_at)
    started = _time(item.started_at) if item.started_at is not None else None
    completed = _time(item.completed_at) if item.completed_at is not None else None
    if started is not None and started < offered:
        raise ValueError("start precedes offer")
    if completed is not None and (started is None or completed < started):
        raise ValueError("completion requires a preceding or simultaneous start")
    outcome = item.outcome
    if outcome is not None and (
        type(outcome) is not str or len(outcome) > _MAX_OUTCOME_LENGTH or outcome not in OUTCOMES
    ):
        raise ValueError("invalid outcome")

    pos = bisect_right(windows, offered, key=attrgetter("start")) - 1
    if pos < 0 or offered >= windows[pos].end:
        raise ValueError("offer outside scoped activity")
    window = windows[pos]
    window.events.append((offered, 1, 0, False))
    if started is not None and started <= window.end:
        counts["started"] += 1
        window.events.append((started, 0, 1, False))
    else:
        counts["not_started"] += 1

    if completed is None or completed > window.end:
        counts["censored"] += 1
        if completed is None and outcome is not None:
            untimed[outcome] += 1
        return

    window.events.append((completed, -1, -1, outcome == "success"))
    counts["completed"] += 1
    if outcome == "success":
        counts["successful"] += 1
    elif outcome is None:
        counts["unknown_outcome"] += 1
    else:
        counts["failed"] += 1
        failures[outcome] += 1


def _measure(window: _Window, gaps: Counter[str], time: Counter[str]) -> tuple[int, int, bool]:
    """Sweep a nonempty window once. All events at an instant act together."""
    previous = last_progress = window.start
    pending = running = continuous = 0
    longest = longest_pending = 0
    saw_success = False
    window.events.append((window.end, 0, 0, False))
    window.events.sort()
    for instant, events in groupby(window.events, key=itemgetter(0)):
        elapsed = instant - previous
        if pending:
            time["in_flight" if running else "waiting_only"] += elapsed
            continuous += elapsed
            longest_pending = max(longest_pending, continuous)
        else:
            time["idle"] += elapsed
            continuous = 0

        progress = False
        for _, pending_delta, running_delta, success in events:
            pending += pending_delta
            running += running_delta
            progress |= success
        if progress:
            if instant > last_progress:
                gaps["between" if saw_success else "leading"] += 1
                longest = max(longest, instant - last_progress)
            saw_success = True
            last_progress = instant
            continuous = 0
        previous = instant

    if window.end > last_progress:
        gaps["trailing" if saw_success else "no_success"] += 1
        longest = max(longest, window.end - last_progress)
    return longest, longest_pending, saw_success


def _distribution(samples: list[int]) -> dict[str, int | float | None]:
    samples.sort()
    n = len(samples)
    result = {"sample_count": n, "max": samples[-1] / 1000 if n else None}
    for p in (50, 95, 99):
        rank = (p * n + 99) // 100
        result[f"p{p}"] = samples[rank - 1] / 1000 if n else None
    return result


def summarize_editor_starvation(
    rows: Sequence[tuple[Offer, Observation]], *, active_intervals: Sequence[ActiveInterval]
) -> dict[str, Any]:
    """Report nearest-rank distributions of one maximum per editor with offers.

    Pair each (guild, board, editor, sequence) once. Observation.offered_at places the offer in
    [start, end) on an aware clock. Adjacent intervals are continuous. Missing
    or later completions are censored at the interval end, including offers
    still waiting to start. A success exactly at the end counts. Schedule
    deadlines and optional metric payloads are never used as event times.

    Elapsed gaps include positive leading and trailing edges. A window with
    offers but no timed success contributes one whole gap. Outstanding gaps
    count only uninterrupted time with at least one pending offer (waiting or
    running), resetting on success or idle time. Concurrent work counts once.
    Entirely quiet windows contribute idle time only. Time totals sum across
    editors. The output contains no identities. For N rows and M intervals,
    sorting and interval lookup take O((N + M) log(N + M)) time and linear space.
    """
    if type(rows) not in (list, tuple) or len(rows) > MAX_ROWS:
        raise ValueError("rows must be a bounded list or tuple")
    if type(active_intervals) not in (list, tuple) or len(active_intervals) > MAX_INTERVALS:
        raise ValueError("activity must be a bounded list or tuple")
    windows = _windows(active_intervals)
    counts = Counter(offered=len(rows), started=0, not_started=0, completed=0,
                     successful=0, failed=0, unknown_outcome=0, censored=0)
    failures: Counter[str] = Counter()
    untimed: Counter[str] = Counter()
    seen = set()
    for row in rows:
        if type(row) is not tuple or len(row) != 2:
            raise ValueError("expected an Offer and Observation pair")
        offer, item = row
        if not isinstance(offer, Offer) or not isinstance(item, Observation):
            raise ValueError("expected an Offer and Observation pair")
        _number(offer.deadline_ns)
        _number(offer.payload_bytes)
        if type(offer.operation) is not str or not offer.operation:
            raise ValueError("expected an operation name")
        scope = _editor(offer)
        identity = (scope, _number(offer.sequence))
        if identity in seen:
            raise ValueError("duplicate scoped offer")
        seen.add(identity)
        _record(item, windows.get(scope, []), counts, failures, untimed)

    gaps = Counter(leading=0, between=0, trailing=0, no_success=0)
    time = Counter(idle=0, waiting_only=0, in_flight=0)
    quiet = no_success = 0
    elapsed_maxima = []
    outstanding_maxima = []
    for intervals in windows.values():
        longest = longest_pending = 0
        has_offers = has_success = False
        for window in intervals:
            if not window.events:
                quiet += 1
                time["idle"] += window.end - window.start
                continue
            elapsed, pending, progress = _measure(window, gaps, time)
            has_offers = True
            has_success |= progress
            longest = max(longest, elapsed)
            longest_pending = max(longest_pending, pending)
        if has_offers:
            elapsed_maxima.append(longest)
            outstanding_maxima.append(longest_pending)
            no_success += not has_success

    return {
        "evidence_class": "fixture",
        "causation_inferred": False,
        "fairness_threshold_applied": False,
        "editors": len(windows),
        "editors_without_offers": len(windows) - len(elapsed_maxima),
        "editors_with_offers_but_no_success": no_success,
        "active_intervals": sum(map(len, windows.values())),
        "intervals_without_offers": quiet,
        "attempts": dict(counts),
        "failure_outcomes": dict(sorted(failures.items())),
        "untimed_outcomes": dict(sorted(untimed.items())),
        "gaps": dict(gaps),
        "time_ms": {key: value / 1000 for key, value in time.items()},
        "longest_gap_ms": _distribution(elapsed_maxima),
        "longest_outstanding_gap_ms": _distribution(outstanding_maxima),
    }
