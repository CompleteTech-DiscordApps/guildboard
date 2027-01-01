"""Measure elapsed contention per synthetic attempt within its board.

This offline companion to t12_contention_overlap observes writer intervals
only. It does not infer operation outcomes or select a conflict policy.

Each unique membership creates at most two writer events. Working storage
is linear in input memberships. Different target sets can revisit a shared
target's transitions, but no pairs of attempts are materialized.
"""

from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
from collections.abc import Mapping, Sequence
from itertools import groupby
from operator import itemgetter
from typing import Any, NamedTuple

from scripts.verification.t12_contention_overlap import _attempts, _identity, _timestamp


# Charge raw entries before deduplication, even on unfinished attempts.
MAX_TARGET_MEMBERSHIPS = 1_000_000

WriterEvent = tuple[int, str, int]  # timestamp, editor, change in active attempts
Transition = tuple[int, int]  # timestamp, change in contested target count


class _Attempt(NamedTuple):
    name: str
    editor: str
    start: int
    end: int
    targets: frozenset[str]


def _attempts_by_board(rows: Sequence[Mapping[str, Any]]) -> dict[str, list[_Attempt]]:
    identities: set[tuple[str, str]] = set()
    boards: dict[str, list[_Attempt]] = defaultdict(list)
    memberships = 0

    for row in rows:
        board = _identity(row.get("board_id"), "board_id")
        name = _identity(row.get("attempt_id"), "attempt_id")
        editor = _identity(row.get("editor_id"), "editor_id")
        if (board, name) in identities:
            raise ValueError("duplicate attempt identity")
        identities.add((board, name))

        start = _timestamp(row.get("start_ns"), "start_ns")
        end = row.get("end_ns")
        if end is not None and _timestamp(end, "end_ns") < start:
            raise ValueError("end precedes start")
        raw = row.get("target_ids")
        if not isinstance(raw, (list, tuple)) or not raw:
            raise ValueError("invalid target_ids")
        memberships += len(raw)
        if memberships > MAX_TARGET_MEMBERSHIPS:
            raise ValueError("too many target memberships")
        targets = frozenset(_identity(target, "target_ids") for target in raw)
        if end is not None:
            boards[board].append(_Attempt(name, editor, start, end, targets))
    return boards


def _transitions(events: list[WriterEvent]) -> list[Transition]:
    """Emit only changes between contested and uncontested at one scoped target."""
    events.sort(key=itemgetter(0))
    active: dict[str, int] = {}
    changes = []
    for timestamp, simultaneous in groupby(events, key=itemgetter(0)):
        was_contested = len(active) >= 2
        for _, editor, delta in simultaneous:
            count = active.get(editor, 0) + delta
            if count:
                active[editor] = count
            else:
                del active[editor]
        contested = len(active) >= 2
        if contested != was_contested:
            changes.append((timestamp, 1 if contested else -1))
    return changes


def _board_timelines(attempts: list[_Attempt]) -> dict[str, list[Transition]]:
    events: dict[str, list[WriterEvent]] = defaultdict(list)
    for attempt in attempts:
        if attempt.start == attempt.end:
            continue
        for target in attempt.targets:
            events[target].append((attempt.start, attempt.editor, 1))
            events[target].append((attempt.end, attempt.editor, -1))

    timelines = {}
    for target, scoped in events.items():
        if len(scoped) == 2:  # Just one start and end.
            continue
        changes = _transitions(scoped)
        if changes:
            timelines[target] = changes
    return timelines


def _elapsed_at_endpoints(
    group: list[_Attempt], timelines: list[list[Transition]], target_count: int
) -> dict[int, tuple[int, int]]:
    """Integrate any/all time once for attempts sharing contested targets.

    Throughout an attempt its own editor is present on every target. Thus a
    second distinct editor is present exactly where that target is contested.
    Taking differences at the attempt's endpoints clips both integrals to it.
    """
    times = {t for attempt in group for t in (attempt.start, attempt.end)}
    first, last = min(times), max(times)
    # A zero delta marks a query. Ties contribute no elapsed time.
    events = [(t, 0) for t in times]
    active = 0
    for changes in timelines:
        left = bisect_left(changes, first, key=itemgetter(0))
        right = bisect_left(changes, last, lo=left, key=itemgetter(0))
        if left and changes[left - 1][1] == 1:
            active += 1
        events.extend(changes[left:right])

    previous = first
    any_ns = all_ns = 0
    elapsed = {}
    events.sort()
    for timestamp, delta in events:
        if active:
            any_ns += timestamp - previous
        if active == target_count:
            all_ns += timestamp - previous
        if delta == 0:
            elapsed[timestamp] = (any_ns, all_ns)
        active += delta
        previous = timestamp
    return elapsed


def summarize_compound_contention(attempts: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Return completed attempts sorted by (board_id, attempt_id).

    As in t12_contention_overlap, each row supplies board_id, attempt_id,
    editor_id, a half-open [start_ns, end_ns) interval and nonempty target_ids.
    A missing or null end counts only as incomplete. At most
    MAX_TARGET_MEMBERSHIPS target entries may be supplied across all rows.
    Repeated IDs within a row count once for measurement.

    any_contested_ns is elapsed time with another writer on at least one
    target. all_contested_ns requires every target to have another writer
    simultaneously, possibly different writers. partial_contested_ns covers
    the remainder of any_contested_ns. Single-target attempts have no partial
    time and zero-length attempts have no contested time.
    """
    rows = _attempts(attempts)
    result = []
    for board, completed in _attempts_by_board(rows).items():
        timelines = _board_timelines(completed)
        # Attempts differing only in never-contested targets can share a sweep.
        # Preserve the original target count when testing for full contention.
        groups: dict[tuple[frozenset[str], int], list[_Attempt]] = defaultdict(list)
        for attempt in completed:
            relevant = frozenset(t for t in attempt.targets if t in timelines)
            groups[relevant, len(attempt.targets)].append(attempt)

        for (targets, target_count), group in groups.items():
            elapsed = _elapsed_at_endpoints(group, [timelines[t] for t in targets], target_count)
            for attempt in group:
                start_any, start_all = elapsed[attempt.start]
                end_any, end_all = elapsed[attempt.end]
                any_ns = end_any - start_any
                all_ns = end_all - start_all
                result.append({
                    "board_id": board,
                    "attempt_id": attempt.name,
                    "target_count": target_count,
                    "duration_ns": attempt.end - attempt.start,
                    "any_contested_ns": any_ns,
                    "all_contested_ns": all_ns,
                    "partial_contested_ns": any_ns - all_ns,
                })

    result.sort(key=itemgetter("board_id", "attempt_id"))
    return {
        "attempt_count": len(rows),
        "measured_attempt_count": len(result),
        "incomplete_attempt_count": len(rows) - len(result),
        "competing_attempt_count": sum(row["any_contested_ns"] > 0 for row in result),
        "attempts": result,
    }
