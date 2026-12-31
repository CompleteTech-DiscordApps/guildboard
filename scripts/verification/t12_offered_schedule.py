"""Generate a lazy deterministic synthetic offered-work schedule from T12 profiles."""

from __future__ import annotations

import heapq
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Iterator


_MATRIX = Path(__file__).resolve().parents[2] / "docs/research/t12-validation-matrix.json"
_CATEGORIES = ("modify", "modify", "modify", "modify", "modify", "modify", "modify",
               "modify", "modify", "modify", "modify", "modify", "modify", "modify",
               "create", "create", "create", "delete", "delete", "compound")


@dataclass(frozen=True)
class Offer:
    """One synthetic offer, with payload size declared but no payload allocated."""

    deadline_ns: int
    guild_index: int
    board_index: int
    editor_index: int
    sequence: int
    operation: str
    payload_bytes: int


@dataclass(frozen=True)
class TargetedOffer:
    """One offer paired with a synthetic contention target.

    ``target_kind`` is ``hotspot`` with index zero, or ``cold`` with an index
    in the configured cold population. These labels model workload contention
    only; they do not define product conflict resolution.
    """

    offer: Offer
    target_kind: str
    target_index: int


def assign_object_targets(
    offers: Iterable[Offer], *, cold_population: int = 1000
) -> Iterator[TargetedOffer]:
    """Assign deterministic per-guild/board hotspot and cold object targets.

    The defaults model the GB-T12.R1 validation matrix's ``contention_candidate``
    (#498). The five-offer cycle makes the fixture reproducible and supplies
    no conflict or reconnect outcomes for #406.

    Each board targets one shared hotspot once per cycle. The other four
    offers rotate through the cold population. Assignments retain the
    original offers in input order.
    """
    if type(cold_population) is not int or cold_population <= 0:
        raise ValueError("cold population must be a positive integer")

    def generate() -> Iterator[TargetedOffer]:
        board_counts: dict[tuple[int, int], int] = {}
        cold_counts: dict[tuple[int, int], int] = {}
        for offer in offers:
            key = (offer.guild_index, offer.board_index)
            position = board_counts.get(key, 0)
            board_counts[key] = position + 1
            if position % 5 == 0:
                yield TargetedOffer(offer, "hotspot", 0)
                continue
            cold_index = cold_counts.get(key, 0) % cold_population
            cold_counts[key] = cold_counts.get(key, 0) + 1
            yield TargetedOffer(offer, "cold", cold_index)

    return generate()


def _profiles(matrix_path: Path) -> dict[str, dict[str, int]]:
    """Read the registered profile dimensions without retaining fixture content."""
    try:
        matrix = json.loads(matrix_path.read_text(encoding="utf-8"))
        profiles = matrix["load_profiles"]
        if not isinstance(profiles, list):
            raise ValueError
        result = {}
        fields = (
            "guilds",
            "boards_per_guild",
            "editors_per_board",
            "operations_per_editor_second",
            "operation_payload_bytes",
            "duration_seconds",
        )
        for profile in profiles:
            if not isinstance(profile, dict) or not isinstance(profile.get("id"), str):
                raise ValueError
            values = {field: profile[field] for field in fields}
            if any(type(value) is not int or value <= 0 for value in values.values()):
                raise ValueError
            result[profile["id"]] = values
        if len(result) != len(profiles):
            raise ValueError
        return result
    except (OSError, UnicodeError, json.JSONDecodeError, KeyError, TypeError, ValueError):
        raise ValueError("invalid load profile registry") from None


def offered_schedule(profile_id: str, *, matrix_path: Path = _MATRIX) -> Iterator[Offer]:
    """Return a deterministic lazy stream for one registered synthetic profile.

    Each editor offers ``rate`` operations per second on an integer-nanosecond
    lattice. The merge uses only one pending deadline per editor, so memory use
    is proportional to the number of editors rather than offered work.
    """
    profiles = _profiles(Path(matrix_path))
    if not isinstance(profile_id, str) or profile_id not in profiles:
        raise ValueError("unknown load profile")
    profile = profiles[profile_id]
    rate = profile["operations_per_editor_second"]
    per_editor_count = rate * profile["duration_seconds"]
    editor_count = profile["guilds"] * profile["boards_per_guild"] * profile["editors_per_board"]
    total = editor_count * per_editor_count
    if total % len(_CATEGORIES):
        raise ValueError("registered load profile does not support the required operation mix")

    def generate() -> Iterator[Offer]:
        pending = []
        for guild in range(profile["guilds"]):
            for board in range(profile["boards_per_guild"]):
                for editor in range(profile["editors_per_board"]):
                    heapq.heappush(pending, (0, guild, board, editor, 0))
        sequence = 0
        while pending:
            deadline, guild, board, editor, editor_sequence = heapq.heappop(pending)
            yield Offer(
                deadline_ns=deadline,
                guild_index=guild,
                board_index=board,
                editor_index=editor,
                sequence=sequence,
                operation=_CATEGORIES[sequence % len(_CATEGORIES)],
                payload_bytes=profile["operation_payload_bytes"],
            )
            sequence += 1
            next_editor_sequence = editor_sequence + 1
            if next_editor_sequence < per_editor_count:
                next_deadline = next_editor_sequence * 1_000_000_000 // rate
                heapq.heappush(
                    pending,
                    (next_deadline, guild, board, editor, next_editor_sequence),
                )

    return generate()
