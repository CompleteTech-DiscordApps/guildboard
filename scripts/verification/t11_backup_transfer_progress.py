"""Observe synthetic backup transfer progress for GB-T11.03.01.T1.

The caller supplies lengths and confirmations for immutable artifacts. No
contents are read. Even full coverage says nothing about restorability.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from heapq import heappop, heappush
from itertools import pairwise
from typing import Literal


MAX_ARTIFACTS = 1024
MAX_EVENTS = 10_000
_MAX_VALUE = 2**63 - 1
Span = tuple[str, int, int]


@dataclass(frozen=True, slots=True)
class RangeEvent:
    """One actual copy or independent confirmation of [start, end) bytes."""

    generation: str
    destination: str
    artifact: str
    kind: Literal["transfer", "verify"]
    at_ms: int
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class Progress:
    """Maximal ranges are ordered by artifact and start, with exclusive ends.

    Uncovered bytes lack verification. They are either pending verification
    after transfer or still untransferred.
    """

    generation: str
    destination: str
    total_bytes: int
    transferred_bytes: int
    verified_bytes: int
    pending_bytes: int
    pending_ranges: tuple[Span, ...]
    untransferred_ranges: tuple[Span, ...]
    uncovered_ranges: tuple[Span, ...]
    last_gain_ms: int | None
    since_last_gain_ms: int

    @property
    def distinct_transferred_bytes(self) -> int:
        return self.verified_bytes + self.pending_bytes

    @property
    def repeat_bytes(self) -> int:
        return self.transferred_bytes - self.distinct_transferred_bytes

    @property
    def uncovered_bytes(self) -> int:
        return self.total_bytes - self.verified_bytes


def _label(value: object) -> bool:
    return (type(value) is str and 0 < len(value) <= 128
            and value.isprintable() and value.strip() == value)


def _count(value: object) -> bool:
    return type(value) is int and 0 <= value <= _MAX_VALUE


def _append(ranges: list[Span], name: str, start: int, end: int) -> None:
    if ranges and ranges[-1][0] == name and ranges[-1][2] == start:
        ranges[-1] = (name, ranges[-1][1], end)
    else:
        ranges.append((name, start, end))


def _coverage(
    length: int, events: list[RangeEvent],
) -> Iterator[tuple[int, int, bool, int | None]]:
    """Sweep byte boundaries, retaining the earliest time for each event kind."""
    starts: dict[int, list[RangeEvent]] = {}
    boundaries = {0, length}
    for event in events:
        starts.setdefault(event.start, []).append(event)
        boundaries.update((event.start, event.end))

    transfers = []
    confirmations = []
    for left, right in pairwise(sorted(boundaries)):
        # All bytes in this span have the same history. Expired entries can
        # stay buried until they reach the top of a time-ordered heap.
        for event in starts.get(left, ()):
            heap = transfers if event.kind == "transfer" else confirmations
            heappush(heap, (event.at_ms, event.end))
        for heap in (transfers, confirmations):
            while heap and heap[0][1] <= left:
                heappop(heap)

        first_verified = confirmations[0][0] if confirmations else None
        if first_verified is not None and (not transfers or transfers[0][0] > first_verified):
            raise ValueError("confirmation precedes transfer")
        yield left, right, bool(transfers), first_verified


def observe_progress(
    lengths: dict[str, int],
    events: list[RangeEvent] | tuple[RangeEvent, ...],
    *,
    generation: str,
    destination: str,
    started_ms: int,
    observed_ms: int,
) -> Progress:
    """Summarize one generation and destination over [started_ms, observed_ms].

    Supply only bytes actually copied before interruption. Every transfer adds
    effort, including retries. Events may arrive in any order. At equal times
    transfers precede confirmations. Only the first confirmation of each byte
    advances progress. Until the first gain, elapsed time runs from started_ms.

    Lengths and times are nonnegative 63-bit integers. Counts are exact even
    when repeated transfers exceed that limit. Work is O(n log n) with O(n)
    space in the number of artifacts and events, independent of byte lengths.
    """
    if not _label(generation) or not _label(destination):
        raise ValueError("invalid backup scope")
    if not _count(started_ms) or not _count(observed_ms) or started_ms > observed_ms:
        raise ValueError("invalid observation window")
    if type(lengths) is not dict or not 0 < len(lengths) <= MAX_ARTIFACTS:
        raise ValueError("invalid artifact inventory")
    if type(events) not in (list, tuple) or len(events) > MAX_EVENTS:
        raise ValueError("invalid range events")

    lengths = lengths.copy()
    events = tuple(events)
    by_artifact: dict[str, list[RangeEvent]] = {}
    for name, length in lengths.items():
        if not _label(name) or not _count(length):
            raise ValueError("invalid artifact declaration")
        by_artifact[name] = []

    transferred = 0
    for event in events:
        if (type(event) is not RangeEvent
                or not _label(event.generation) or event.generation != generation
                or not _label(event.destination) or event.destination != destination
                or not _label(event.artifact) or event.artifact not in by_artifact):
            raise ValueError("invalid range scope")
        if (type(event.kind) is not str or event.kind not in ("transfer", "verify")
                or not _count(event.at_ms) or not started_ms <= event.at_ms <= observed_ms
                or not _count(event.start) or not _count(event.end)
                or not event.start < event.end <= lengths[event.artifact]):
            raise ValueError("invalid range event")
        by_artifact[event.artifact].append(event)
        if event.kind == "transfer":
            transferred += event.end - event.start

    pending: list[Span] = []
    untransferred: list[Span] = []
    uncovered: list[Span] = []
    verified_bytes = pending_bytes = 0
    last_gain = None
    for name, length in sorted(lengths.items()):
        for left, right, copied, first_verified in _coverage(length, by_artifact[name]):
            if first_verified is not None:
                # The latest first confirmation is the last actual gain.
                verified_bytes += right - left
                if last_gain is None or first_verified > last_gain:
                    last_gain = first_verified
                continue

            _append(uncovered, name, left, right)
            if copied:
                pending_bytes += right - left
                _append(pending, name, left, right)
            else:
                _append(untransferred, name, left, right)

    return Progress(
        generation=generation,
        destination=destination,
        total_bytes=sum(lengths.values()),
        transferred_bytes=transferred,
        verified_bytes=verified_bytes,
        pending_bytes=pending_bytes,
        pending_ranges=tuple(pending),
        untransferred_ranges=tuple(untransferred),
        uncovered_ranges=tuple(uncovered),
        last_gain_ms=last_gain,
        since_last_gain_ms=observed_ms - (started_ms if last_gain is None else last_gain),
    )
