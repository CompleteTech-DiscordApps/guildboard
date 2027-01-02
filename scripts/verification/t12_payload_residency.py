"""Estimate synthetic in-flight declared payload bytes for a T12 run.

This is a byte-time estimate from supplied attempt intervals. It does not
measure throughput, process RSS, transport framing, compression, or wire bytes.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from scripts.verification.t12_offered_schedule import Offer


@dataclass(frozen=True)
class AttemptInterval:
    """One started command attempt, scoped to its registered offer.

    Retry attempts use the same scoped offer identity and a distinct positive
    ``attempt`` number. A missing completion means the attempt remains resident
    through the inclusive drain instant.
    """

    guild_index: int
    board_index: int
    editor_index: int
    sequence: int
    attempt: int
    started_at_ns: int
    completed_at_ns: int | None = None


@dataclass(frozen=True)
class Residency:
    """Payload residency metrics for one operation or the combined run."""

    peak_bytes: int
    byte_time_bytes_ns: int
    remaining_bytes_at_drain: int


@dataclass(frozen=True)
class PayloadResidency:
    """Deterministic operation breakdown plus combined payload residency."""

    drain_at_ns: int
    by_operation: dict[str, Residency]
    combined: Residency

    def as_dict(self) -> dict[str, object]:
        """Return a JSON-ready object with stable ordering and integer values."""
        return {
            "evidence_class": "fixture",
            "drain_at_ns": self.drain_at_ns,
            "by_operation": {
                name: {
                    "peak_bytes": item.peak_bytes,
                    "byte_time_bytes_ns": item.byte_time_bytes_ns,
                    "remaining_bytes_at_drain": item.remaining_bytes_at_drain,
                }
                for name, item in sorted(self.by_operation.items())
            },
            "combined": {
                "peak_bytes": self.combined.peak_bytes,
                "byte_time_bytes_ns": self.combined.byte_time_bytes_ns,
                "remaining_bytes_at_drain": self.combined.remaining_bytes_at_drain,
            },
        }


def _nonnegative_int(value: object) -> bool:
    return type(value) is int and value >= 0


def _offer_identity(offer: Offer) -> tuple[int, int, int, int]:
    return (offer.guild_index, offer.board_index, offer.editor_index, offer.sequence)


def _residency(rows: list[tuple[int, int, int | None]], drain_at_ns: int) -> Residency:
    """Measure half-open [start, completion) byte intervals through drain."""
    events: dict[int, int] = {0: 0, drain_at_ns: 0}
    remaining = 0
    for started, payload, completed in rows:
        if started <= drain_at_ns and (completed is None or completed > drain_at_ns):
            remaining += payload
        if started == drain_at_ns:
            if completed is None or completed > drain_at_ns:
                events[drain_at_ns] += payload
            continue
        end = drain_at_ns if completed is None else min(completed, drain_at_ns)
        if started < end:
            events[started] = events.get(started, 0) + payload
            events[end] = events.get(end, 0) - payload
    active = 0
    peak = 0
    byte_time = 0
    previous = 0
    for timestamp in sorted(events):
        byte_time += active * (timestamp - previous)
        active += events[timestamp]
        peak = max(peak, active)
        previous = timestamp
    # Incomplete and post-drain attempts are still resident at the inclusive
    # drain instant, whose combined occupancy can exceed every earlier sweep
    # interval (the drain event itself releases these rows from the sweep).
    return Residency(max(peak, remaining), byte_time, remaining)


def measure_payload_residency(
    offers: Iterable[Offer],
    attempts: Iterable[AttemptInterval],
    *,
    drain_at_ns: int,
) -> PayloadResidency:
    """Join synthetic attempts to offers and estimate payload bytes over time.

    Every attempt must match one offered command exactly by scoped identity.
    Retry attempts count as separate resident copies. Input order does not
    affect the result. Completion at the drain instant is complete there;
    missing and post-drain completions remain resident at drain.
    """
    if not _nonnegative_int(drain_at_ns):
        raise ValueError("drain_at_ns must be a non-negative integer")

    registered: dict[tuple[int, int, int, int], Offer] = {}
    operations: set[str] = set()
    for offer in offers:
        if type(offer) is not Offer:
            raise ValueError("invalid offer")
        identity = _offer_identity(offer)
        if (not _nonnegative_int(offer.deadline_ns)
                or any(not _nonnegative_int(value) for value in identity)
                or not _nonnegative_int(offer.payload_bytes)
                or not isinstance(offer.operation, str) or not offer.operation):
            raise ValueError("invalid offer")
        if identity in registered:
            raise ValueError("duplicate scoped offer identity")
        registered[identity] = offer
        operations.add(offer.operation)

    seen: set[tuple[int, int, int, int, int]] = set()
    operation_rows: dict[str, list[tuple[int, int, int | None]]] = {}
    combined_rows: list[tuple[int, int, int | None]] = []
    for item in attempts:
        if type(item) is not AttemptInterval:
            raise ValueError("invalid attempt interval")
        identity = (item.guild_index, item.board_index, item.editor_index, item.sequence)
        attempt_identity = (*identity, item.attempt)
        if (any(not _nonnegative_int(value) for value in identity)
                or type(item.attempt) is not int or item.attempt < 1
                or not _nonnegative_int(item.started_at_ns)
                or (item.completed_at_ns is not None
                    and not _nonnegative_int(item.completed_at_ns))):
            raise ValueError("invalid attempt interval")
        if item.started_at_ns > drain_at_ns:
            raise ValueError("attempt starts after drain")
        if (item.completed_at_ns is not None
                and item.completed_at_ns < item.started_at_ns):
            raise ValueError("attempt completion precedes start")
        offer = registered.get(identity)
        if offer is None:
            raise ValueError("attempt has no scoped offer")
        if attempt_identity in seen:
            raise ValueError("duplicate scoped attempt identity")
        seen.add(attempt_identity)
        row = (item.started_at_ns, offer.payload_bytes, item.completed_at_ns)
        operation_rows.setdefault(offer.operation, []).append(row)
        combined_rows.append(row)

    by_operation = {
        name: _residency(operation_rows.get(name, []), drain_at_ns)
        for name in sorted(operations)
    }
    return PayloadResidency(
        drain_at_ns=drain_at_ns,
        by_operation=by_operation,
        combined=_residency(combined_rows, drain_at_ns),
    )
