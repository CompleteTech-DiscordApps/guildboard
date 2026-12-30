"""Evaluate synthetic replay tails against explicit per-board bounds.

This module only measures caller-supplied observations. It makes no snapshot,
compaction, transfer, or production fallback decision.
"""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class Snapshot:
    guild: str
    board: str
    lineage: str
    revision: int
    transfer_bytes: int | None


@dataclass(frozen=True)
class Event:
    guild: str
    board: str
    lineage: str
    revision: int
    encoded_bytes: int | None


@dataclass(frozen=True)
class Candidate:
    snapshot: Snapshot
    target_revision: int


@dataclass(frozen=True)
class CandidateResult:
    candidate: Candidate
    feasible: bool
    reason: str | None
    tail_events: int
    tail_bytes: int | None
    snapshot_bytes: int | None


def _valid_bound(value: object) -> bool:
    return type(value) is int and value >= 0


def evaluate_candidates(
    candidates: Iterable[Candidate],
    events: Iterable[Event],
    max_tail_events: int | None,
    max_tail_bytes: int | None,
) -> list[CandidateResult]:
    """Return feasibility for each snapshot-to-target cut in O(E log E + C log E).

    Event observations are indexed once by exact guild, board, and lineage.
    Each candidate uses binary searches and prefix totals, so overlapping tails
    do not repeatedly scan the event history. Revisions in the inclusive tail
    must cover every integer from snapshot.revision + 1 through target_revision.
    """
    candidate_list = list(candidates)
    if not _valid_bound(max_tail_events) or not _valid_bound(max_tail_bytes):
        return [
            CandidateResult(candidate, False, "replay_bound_unavailable", 0, None,
                            candidate.snapshot.transfer_bytes)
            for candidate in candidate_list
        ]

    grouped: dict[tuple[str, str, str], list[Event]] = {}
    for event in events:
        grouped.setdefault((event.guild, event.board, event.lineage), []).append(event)

    # Store sorted revisions, byte prefix sums (treating unavailable sizes as
    # zero only internally), and prefix counts of unavailable observations.
    indexes: dict[
        tuple[str, str, str], tuple[list[int], list[int], list[int], list[int]]
    ] = {}
    for scope, scoped_events in grouped.items():
        scoped_events.sort(key=lambda item: item.revision)
        revisions = []
        byte_prefix = [0]
        unavailable_prefix = [0]
        duplicate_prefix = [0]
        for event in scoped_events:
            revisions.append(event.revision)
            size = event.encoded_bytes
            size_valid = type(size) is int and size >= 0
            byte_prefix.append(byte_prefix[-1] + (size if size_valid else 0))
            unavailable_prefix.append(unavailable_prefix[-1] + (not size_valid))
            duplicate_prefix.append(
                duplicate_prefix[-1] + bool(revisions[-1] == revisions[-2])
                if len(revisions) > 1 else duplicate_prefix[-1]
            )
        indexes[scope] = (revisions, byte_prefix, unavailable_prefix, duplicate_prefix)

    results = []
    for candidate in candidate_list:
        snapshot = candidate.snapshot
        snapshot_bytes = snapshot.transfer_bytes
        if (type(snapshot.revision) is not int or type(candidate.target_revision) is not int
                or snapshot.revision < 0 or candidate.target_revision < snapshot.revision):
            results.append(CandidateResult(candidate, False, "invalid_cut_range", 0, 0,
                                           snapshot_bytes))
            continue

        start_revision = snapshot.revision + 1
        end_revision = candidate.target_revision
        scope = (snapshot.guild, snapshot.board, snapshot.lineage)
        revisions, byte_prefix, unavailable_prefix, duplicate_prefix = indexes.get(
            scope, ([], [0], [0], [0])
        )
        left = bisect_left(revisions, start_revision)
        right = bisect_right(revisions, end_revision)
        count = right - left
        byte_total = byte_prefix[right] - byte_prefix[left]
        unavailable_sizes = unavailable_prefix[right] - unavailable_prefix[left]
        tail_bytes = None if unavailable_sizes else byte_total

        expected_count = end_revision - snapshot.revision
        duplicates = duplicate_prefix[right] - duplicate_prefix[left]
        duplicate = duplicates > 0
        gap = count - duplicates != expected_count
        reason = None
        if duplicate:
            reason = "duplicate_revision"
        elif gap:
            reason = "tail_gap"
        elif unavailable_sizes:
            reason = "tail_size_unavailable"
        elif count > max_tail_events:
            reason = "tail_event_limit"
        elif byte_total > max_tail_bytes:
            reason = "tail_byte_limit"
        results.append(CandidateResult(candidate, reason is None, reason, count, tail_bytes,
                                       snapshot_bytes))
    return results
