"""Measure synthetic offered-work start-order inversions.

This summarizes supplied monotonic observations only. It excludes completion
timing and makes no claim about durable operation order or runtime behavior.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Sequence

from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000


@dataclass(frozen=True)
class StartObservation:
    """One monotonic start time joined by the full offered-work identity."""

    guild_index: int
    board_index: int
    editor_index: int
    sequence: int
    started_at_ns: int


def _identity(offer: Offer) -> tuple[int, int, int, int]:
    return (offer.guild_index, offer.board_index, offer.editor_index, offer.sequence)


class _Fenwick:
    def __init__(self, size: int):
        self.values = [0] * (size + 1)

    def add(self, index: int) -> None:
        index += 1
        while index < len(self.values):
            self.values[index] += 1
            index += index & -index

    def prefix(self, end: int) -> int:
        """Count values at compressed indices strictly below end."""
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

    def set_max(self, index: int, value: int) -> None:
        node = self.width + index
        self.values[node] = max(self.values[node], value)
        node //= 2
        while node:
            self.values[node] = max(self.values[2 * node], self.values[2 * node + 1])
            node //= 2

    def maximum(self, start: int, stop: int) -> int:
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


def summarize_start_inversions(
    offers: Sequence[Offer], observations: Sequence[StartObservation]
) -> dict[str, Any]:
    """Count strict deadline/start reversals in O(n log n) per editor.

    For each guild/board/editor, a pair is inverted when its earlier deadline
    starts strictly after the later deadline. Equal deadlines and equal start
    times are ties. ``max_displacement_ns`` is the largest positive difference
    between the deadlines in any inverted pair.
    """
    if not isinstance(offers, (list, tuple)) or not isinstance(observations, (list, tuple)):
        raise ValueError("offers and starts must be bounded lists or tuples")
    if len(offers) > MAX_ROWS or len(observations) > MAX_ROWS:
        raise ValueError("offers and starts exceed the row limit")

    scheduled: dict[tuple[int, int, int, int], Offer] = {}
    sequence_scopes: dict[int, set[tuple[int, int, int]]] = defaultdict(set)
    groups: dict[tuple[int, int, int], list[Offer]] = defaultdict(list)
    for index, offer in enumerate(offers):
        if not isinstance(offer, Offer):
            raise ValueError(f"offer {index} must be an Offer")
        identity = _identity(offer)
        if (any(type(part) is not int or part < 0 for part in identity)
                or type(offer.deadline_ns) is not int or offer.deadline_ns < 0):
            raise ValueError(f"offer {index} has invalid identity or deadline")
        if identity in scheduled:
            raise ValueError(f"offer {index} duplicates a scheduled identity")
        scheduled[identity] = offer
        groups[identity[:3]].append(offer)
        sequence_scopes[offer.sequence].add(identity[:3])

    starts: dict[tuple[int, int, int, int], int] = {}
    for index, observation in enumerate(observations):
        if not isinstance(observation, StartObservation):
            raise ValueError(f"start observation {index} is invalid")
        identity = (observation.guild_index, observation.board_index,
                    observation.editor_index, observation.sequence)
        started = observation.started_at_ns
        if (any(type(part) is not int or part < 0 for part in identity)
                or type(started) is not int or started < 0):
            raise ValueError(f"start observation {index} is invalid")
        match = scheduled.get(identity)
        if match is None:
            scopes = sequence_scopes.get(observation.sequence)
            if scopes and identity[:3] not in scopes:
                raise ValueError(f"start observation {index} has a mismatched scope")
            raise ValueError(f"start observation {index} does not match an offer")
        if identity in starts:
            raise ValueError(f"start observation {index} duplicates an observation")
        starts[identity] = started

    result_groups: list[dict[str, int]] = []
    total_inversions = 0
    for scope in sorted(groups):
        group = groups[scope]
        deadlines = sorted({offer.deadline_ns for offer in group})
        deadline_rank = {deadline: index for index, deadline in enumerate(deadlines)}
        started_rows = sorted(
            ((starts[_identity(offer)], offer) for offer in group if _identity(offer) in starts),
            key=lambda row: (row[0], row[1].deadline_ns, row[1].sequence),
        )
        counts = _Fenwick(len(deadlines))
        max_deadlines = _MaxTree(len(deadlines))
        inversions = 0
        max_displacement = 0
        seen = 0
        cursor = 0
        while cursor < len(started_rows):
            stop = cursor + 1
            start_time = started_rows[cursor][0]
            while stop < len(started_rows) and started_rows[stop][0] == start_time:
                stop += 1
            # Only strictly earlier starts can overtake the current offer.
            for _, offer in started_rows[cursor:stop]:
                rank = deadline_rank[offer.deadline_ns]
                earlier_or_equal = counts.prefix(rank + 1)
                inversions += seen - earlier_or_equal
                later_deadline = max_deadlines.maximum(rank + 1, len(deadlines))
                if later_deadline >= 0:
                    max_displacement = max(max_displacement, later_deadline - offer.deadline_ns)
            # Batch insertion ensures simultaneous starts are ties.
            for _, offer in started_rows[cursor:stop]:
                rank = deadline_rank[offer.deadline_ns]
                counts.add(rank)
                max_deadlines.set_max(rank, offer.deadline_ns)
                seen += 1
            cursor = stop

        total_inversions += inversions
        result_groups.append({
            "guild_index": scope[0],
            "board_index": scope[1],
            "editor_index": scope[2],
            "offered": len(group),
            "started": len(started_rows),
            "unstarted": len(group) - len(started_rows),
            "inversions": inversions,
            "max_displacement_ns": max_displacement,
        })

    return {
        "groups": result_groups,
        "totals": {
            "offered": len(offers),
            "started": len(starts),
            "unstarted": len(offers) - len(starts),
            "inversions": total_inversions,
            "max_displacement_ns": max(
                (group["max_displacement_ns"] for group in result_groups), default=0
            ),
        },
        "interpretation": (
            "Synthetic start-order inversions describe observed generator timing only; "
            "completion timing and durable revision order are excluded."
        ),
    }
