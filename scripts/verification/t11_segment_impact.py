"""Assess synthetic replay coverage changes after withdrawing segment copies."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from t11_replay_chain import ReplaySegment, verify_replay_chain


MAX_TARGETS = 1_000
MAX_COPIES = 10_000


@dataclass(frozen=True)
class SegmentCopy:
    """One declared copy of a replay segment; no artifact is opened."""

    copy_ref: str
    segment: ReplaySegment


@dataclass(frozen=True)
class TargetInventory:
    """Synthetic replay inventory for one declared restore target."""

    target_ref: str
    generation: str
    base_position: int
    target_position: int
    copies: tuple[SegmentCopy, ...]


def _valid_ref(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _validate(targets: object, withdrawals: object) -> tuple[list[TargetInventory], list[str]]:
    if not isinstance(targets, (tuple, list)) or len(targets) > MAX_TARGETS:
        raise ValueError("targets must be a bounded list or tuple")
    if not isinstance(withdrawals, (tuple, list)) or len(withdrawals) > MAX_COPIES:
        raise ValueError("withdrawals must be a bounded list or tuple")
    checked: list[TargetInventory] = []
    refs: set[str] = set()
    all_copy_refs: set[str] = set()
    copy_count = 0
    for target in targets:
        if not isinstance(target, TargetInventory):
            raise ValueError("invalid target inventory")
        if not _valid_ref(target.target_ref) or target.target_ref in refs:
            raise ValueError("target references must be nonempty and unique")
        refs.add(target.target_ref)
        if not isinstance(target.generation, str) or not target.generation:
            raise ValueError("invalid target generation")
        if not isinstance(target.copies, tuple):
            raise ValueError("target copies must be a tuple")
        copy_refs: set[str] = set()
        for copy in target.copies:
            copy_count += 1
            if copy_count > MAX_COPIES:
                raise ValueError("too many segment copies")
            if not isinstance(copy, SegmentCopy) or not _valid_ref(copy.copy_ref):
                raise ValueError("invalid segment copy")
            if copy.copy_ref in copy_refs:
                raise ValueError("copy references must be unique within a target")
            if not isinstance(copy.segment, ReplaySegment):
                raise ValueError("invalid segment evidence")
            copy_refs.add(copy.copy_ref)
            all_copy_refs.add(copy.copy_ref)
        # Reuse the established verifier's input validation before impact analysis.
        verify_replay_chain(
            target.base_position,
            target.target_position,
            target.generation,
            [copy.segment for copy in target.copies],
        )
        checked.append(target)
    requested: list[str] = []
    seen: set[str] = set()
    for copy_ref in withdrawals:
        if not _valid_ref(copy_ref):
            raise ValueError("withdrawn copy references must be nonempty strings")
        if copy_ref in seen:
            raise ValueError("withdrawn copy references must be unique")
        seen.add(copy_ref)
        requested.append(copy_ref)
    missing = [copy_ref for copy_ref in requested if copy_ref not in all_copy_refs]
    return checked, missing


def _merge(ranges: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    merged: list[tuple[int, int]] = []
    for start, end in sorted(ranges):
        if merged and start <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _subtract(left: list[tuple[int, int]], right: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Return intervals in left not covered by right, without position expansion."""
    result: list[tuple[int, int]] = []
    right = _merge(right)
    for start, end in left:
        cursor = start
        for other_start, other_end in right:
            if other_end < cursor:
                continue
            if other_start > end:
                break
            if cursor < other_start:
                result.append((cursor, min(end, other_start - 1)))
            cursor = max(cursor, other_end + 1)
            if cursor > end:
                break
        if cursor <= end:
            result.append((cursor, end))
    return result


def _intersect(left: tuple[int, int], right: tuple[int, int]) -> tuple[int, int] | None:
    start, end = max(left[0], right[0]), min(left[1], right[1])
    return (start, end) if start <= end else None


def assess_segment_impact(
    targets: tuple[TargetInventory, ...] | list[TargetInventory],
    withdraw_copy_refs: tuple[str, ...] | list[str],
) -> dict[str, list]:
    """Compare replay findings before and after synthetic copy withdrawals.

    Ranges stay compressed intervals. A contradiction in the original inventory
    remains a contradiction in the assessment even if withdrawing one witness
    removes it from the post-withdrawal verifier result.
    """
    inventories, missing = _validate(targets, withdraw_copy_refs)
    withdrawn = set(withdraw_copy_refs)
    affected: list[dict] = []
    for target in inventories:
        target_withdrawals = [copy for copy in target.copies if copy.copy_ref in withdrawn]
        if not target_withdrawals:
            continue
        before = verify_replay_chain(
            target.base_position, target.target_position, target.generation,
            [copy.segment for copy in target.copies],
        )
        after = verify_replay_chain(
            target.base_position, target.target_position, target.generation,
            [copy.segment for copy in target.copies if copy.copy_ref not in withdrawn],
        )
        new_gaps = _subtract(after["gaps"], before["gaps"])
        # Existing contradictions are never converted into positive proof by removal.
        retained_contradictions = _merge(before["contradictions"])
        newly_exposed = _subtract(new_gaps, retained_contradictions)
        remaining = [copy for copy in target.copies if copy.copy_ref not in withdrawn]
        surviving_ranges = []
        for removed in target_withdrawals:
            if removed.segment.generation != target.generation or removed.segment.verification != "verified":
                continue
            for copy in remaining:
                if (copy.segment.generation == target.generation
                        and copy.segment.verification == "verified"
                        and copy.segment.identity == removed.segment.identity):
                    overlap = _intersect(
                        (removed.segment.start, removed.segment.end),
                        (copy.segment.start, copy.segment.end),
                    )
                    if overlap:
                        surviving_ranges.append(overlap)
        surviving = _subtract(_merge(surviving_ranges), retained_contradictions)
        contradictions = _merge(before["contradictions"] + after["contradictions"])
        if not (newly_exposed or surviving or contradictions):
            continue
        affected.append({
            "target_ref": target.target_ref,
            "pre_existing_gaps": before["gaps"],
            "newly_exposed_ranges": newly_exposed,
            "surviving_equivalent_copies": surviving,
            "contradictory_ranges": contradictions,
        })
    return {"affected_targets": affected, "missing_withdrawals": missing}
