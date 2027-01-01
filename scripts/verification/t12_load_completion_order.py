"""Compare scheduled and terminal order in bounded synthetic T12 load runs.

This summarizes supplied observations only. Timing inversions do not establish
durable revision order or any runtime/platform behavior.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Sequence

from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000


@dataclass(frozen=True)
class TerminalObservation:
    """A terminal timestamp joined by the full offered-work identity."""

    guild_index: int
    board_index: int
    editor_index: int
    sequence: int
    completed_at: datetime


def _identity(value: Offer | TerminalObservation) -> tuple[int, int, int, int]:
    return (value.guild_index, value.board_index, value.editor_index, value.sequence)


class _Fenwick:
    def __init__(self, size: int):
        self.values = [0] * (size + 1)

    def add(self, index: int, amount: int = 1) -> None:
        index += 1
        while index < len(self.values):
            self.values[index] += amount
            index += index & -index

    def prefix(self, end: int) -> int:
        """Return the count at indices strictly less than end."""
        total = 0
        while end:
            total += self.values[end]
            end -= end & -end
        return total


class _MaxTree:
    def __init__(self, size: int):
        width = 1
        while width < size:
            width *= 2
        self.width = width
        self.values = [-1] * (2 * width)

    def set(self, index: int, value: int) -> None:
        node = self.width + index
        self.values[node] = max(self.values[node], value)
        node //= 2
        while node:
            self.values[node] = max(self.values[node * 2], self.values[node * 2 + 1])
            node //= 2

    def maximum(self, start: int, stop: int) -> int:
        """Return the maximum value in the half-open index range."""
        left, right = self.width + start, self.width + stop
        result = -1
        while left < right:
            if left & 1:
                result = max(result, self.values[left])
                left += 1
            if right & 1:
                right -= 1
                result = max(result, self.values[right])
            left //= 2
            right //= 2
        return result


def summarize_completion_order(
    offers: Sequence[Offer], terminal: Sequence[TerminalObservation]
) -> dict[str, Any]:
    """Count strict completion inversions and maximum schedule-rank gap.

    Offers are ordered within each guild/board/editor group by their sequence
    in the supplied schedule. A pair is an inversion when an earlier offered
    item completes strictly after a later offered item. Equal timestamps are
    ties and contribute neither inversions nor displacement. Both inversion
    count and maximum inverted rank gap are computed in O(n log n).
    """
    if not isinstance(offers, (list, tuple)) or not isinstance(terminal, (list, tuple)):
        raise ValueError("offers and terminal must be bounded lists or tuples")
    if len(offers) > MAX_ROWS or len(terminal) > MAX_ROWS:
        raise ValueError("offers and terminal exceed the row limit")

    scheduled: dict[tuple[int, int, int, int], Offer] = {}
    sequence_scopes: dict[int, set[tuple[int, int, int]]] = defaultdict(set)
    groups: dict[tuple[int, int, int], list[Offer]] = defaultdict(list)
    for index, offer in enumerate(offers):
        if not isinstance(offer, Offer):
            raise ValueError(f"offer {index} must be an Offer")
        identity = _identity(offer)
        if identity in scheduled:
            raise ValueError(f"offer {index} duplicates a scheduled identity")
        if any(type(part) is not int or part < 0 for part in identity):
            raise ValueError(f"offer {index} has an invalid identity")
        scheduled[identity] = offer
        scope = identity[:3]
        groups[scope].append(offer)
        sequence_scopes[offer.sequence].add(scope)

    completions: dict[tuple[int, int, int, int], datetime] = {}
    for index, observation in enumerate(terminal):
        if not isinstance(observation, TerminalObservation):
            raise ValueError(f"terminal observation {index} must be TerminalObservation")
        identity = _identity(observation)
        if any(type(part) is not int or part < 0 for part in identity):
            raise ValueError(f"terminal observation {index} has an invalid identity")
        if identity in completions:
            raise ValueError(f"terminal observation {index} duplicates a completion")
        if identity not in scheduled:
            scopes = sequence_scopes.get(observation.sequence)
            if scopes and identity[:3] not in scopes:
                raise ValueError(f"terminal observation {index} has a mismatched scope")
            raise ValueError(f"terminal observation {index} does not match an offer")
        completed_at = observation.completed_at
        if (not isinstance(completed_at, datetime) or completed_at.tzinfo is None
                or completed_at.utcoffset() is None or completed_at.utcoffset() != timezone.utc.utcoffset(completed_at)):
            raise ValueError(f"terminal observation {index} needs a UTC timestamp")
        completions[identity] = completed_at

    result_groups: list[dict[str, int]] = []
    total_inversions = 0
    unfinished = 0
    for scope in sorted(groups):
        ordered = sorted(groups[scope], key=lambda item: item.sequence)
        rank = {_identity(offer): position for position, offer in enumerate(ordered)}
        finished = [(completions[_identity(offer)], rank[_identity(offer)])
                    for offer in ordered if _identity(offer) in completions]
        unfinished += len(ordered) - len(finished)
        finished.sort(key=lambda item: item[0])
        counts = _Fenwick(len(ordered))
        maximums = _MaxTree(len(ordered))
        inversions = 0
        max_displacement = 0
        seen = 0
        cursor = 0
        while cursor < len(finished):
            stop = cursor + 1
            while stop < len(finished) and finished[stop][0] == finished[cursor][0]:
                stop += 1
            for _, current_rank in finished[cursor:stop]:
                # Prior completions with a larger scheduled rank were later
                # offers that overtook this one.
                inversions += seen - counts.prefix(current_rank + 1)
                later_rank = maximums.maximum(current_rank + 1, len(ordered))
                if later_rank >= 0:
                    max_displacement = max(max_displacement, later_rank - current_rank)
            for _, current_rank in finished[cursor:stop]:
                counts.add(current_rank)
                maximums.set(current_rank, current_rank)
                seen += 1
            cursor = stop
        total_inversions += inversions
        result_groups.append({
            "guild_index": scope[0],
            "board_index": scope[1],
            "editor_index": scope[2],
            "scheduled": len(ordered),
            "completed": len(finished),
            "unfinished": len(ordered) - len(finished),
            "inversions": inversions,
            "max_displacement": max_displacement,
        })

    return {
        "groups": result_groups,
        "totals": {
            "scheduled": len(offers),
            "completed": len(completions),
            "unfinished": unfinished,
            "inversions": total_inversions,
            "max_displacement": max((group["max_displacement"] for group in result_groups), default=0),
        },
        "interpretation": (
            "Completion-time inversions describe observed timing only; they do not establish durable revision order."
        ),
    }
