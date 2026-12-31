"""Measure rolling peaks in an ordered stream of synthetic ``Offer`` rows.

Each candidate interval is half-open: ``[start_ns, start_ns + duration_ns)``.
Candidates start at an observed offer deadline. Tied offers are processed as a
single deadline group, so neither peak depends on their input ordering.
"""

from __future__ import annotations

from collections import Counter, deque
from dataclasses import dataclass
from typing import Iterable

from scripts.verification.t12_offered_schedule import Offer


@dataclass(frozen=True)
class Peak:
    """The earliest interval attaining one metric's maximum."""

    start_ns: int | None
    offer_count: int
    payload_bytes: int
    boards: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class BurstSummary:
    """Count and payload-byte peaks for one positive interval duration."""

    duration_ns: int
    count_peak: Peak
    byte_peak: Peak


class _Window:
    def __init__(self, duration_ns: int) -> None:
        self.duration_ns = duration_ns
        self.rows: deque[Offer] = deque()
        self.count = 0
        self.payload_bytes = 0
        self.boards: Counter[tuple[int, int]] = Counter()
        self.count_best = Peak(None, 0, 0, ())
        self.bytes_best = Peak(None, 0, 0, ())

    def add(self, row: Offer) -> None:
        self.rows.append(row)
        self.count += 1
        self.payload_bytes += row.payload_bytes
        self.boards[(row.guild_index, row.board_index)] += 1

    def _remove_oldest_deadline(self) -> None:
        deadline = self.rows[0].deadline_ns
        while self.rows and self.rows[0].deadline_ns == deadline:
            row = self.rows.popleft()
            self.count -= 1
            self.payload_bytes -= row.payload_bytes
            board = (row.guild_index, row.board_index)
            self.boards[board] -= 1
            if self.boards[board] == 0:
                del self.boards[board]

    def _consider(self, start_ns: int) -> None:
        if self.count > self.count_best.offer_count:
            self.count_best = Peak(
                start_ns, self.count, self.payload_bytes, tuple(sorted(self.boards))
            )
        if self.bytes_best.start_ns is None or self.payload_bytes > self.bytes_best.payload_bytes:
            self.bytes_best = Peak(
                start_ns, self.count, self.payload_bytes, tuple(sorted(self.boards))
            )

    def advance(self, deadline_ns: int) -> None:
        """Finalize all starts whose half-open interval ended by deadline."""
        while self.rows and self.rows[0].deadline_ns + self.duration_ns <= deadline_ns:
            start = self.rows[0].deadline_ns
            # The deque invariant excludes offers at or beyond this end: they
            # were preceded by this expiry before being appended.
            self._consider(start)
            self._remove_oldest_deadline()

    def finish(self) -> None:
        while self.rows:
            start = self.rows[0].deadline_ns
            self._consider(start)
            self._remove_oldest_deadline()


def measure_bursts(offers: Iterable[Offer], durations_ns: Iterable[int]) -> tuple[BurstSummary, ...]:
    """Measure count and byte peaks for each supplied positive duration.

    Offers are consumed once and must arrive in nondecreasing deadline order.
    For each duration, storage holds only offers that can still contribute to
    an unfinalized interval (plus one tied-deadline group). Board identifiers
    are reported as ``(guild_index, board_index)`` pairs.
    """
    durations = tuple(durations_ns)
    if any(type(duration) is not int or duration <= 0 for duration in durations):
        raise ValueError("durations must be positive integer nanoseconds")
    windows = [_Window(duration) for duration in durations]
    previous_deadline: int | None = None
    pending: list[Offer] = []

    def flush_group() -> None:
        if not pending:
            return
        deadline = pending[0].deadline_ns
        for window in windows:
            window.advance(deadline)
            for item in pending:
                window.add(item)
        pending.clear()

    for index, row in enumerate(offers):
        if type(row) is not Offer:
            raise ValueError(f"offer {index} must be an Offer")
        for name, value in (
            ("deadline_ns", row.deadline_ns),
            ("guild_index", row.guild_index),
            ("board_index", row.board_index),
            ("editor_index", row.editor_index),
            ("sequence", row.sequence),
            ("payload_bytes", row.payload_bytes),
        ):
            if type(value) is not int or value < 0:
                raise ValueError(f"offer {index} {name} must be a nonnegative integer")
        if not isinstance(row.operation, str) or not row.operation:
            raise ValueError(f"offer {index} operation must be a nonempty string")
        if previous_deadline is not None and row.deadline_ns < previous_deadline:
            raise ValueError("offer deadlines must be nondecreasing")
        if pending and row.deadline_ns != pending[0].deadline_ns:
            flush_group()
        pending.append(row)
        previous_deadline = row.deadline_ns

    flush_group()
    for window in windows:
        window.finish()
    return tuple(
        BurstSummary(window.duration_ns, window.count_best, window.bytes_best)
        for window in windows
    )
