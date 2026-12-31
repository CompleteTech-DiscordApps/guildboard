"""Summarize supplied synthetic per-board observations across a pressure phase.

This diagnostic does not generate traffic, infer causation, assess fairness, or
apply a latency or capacity threshold. Board identity is the scoped pair of
guild and board identifiers. Offers belong to the phase containing offered_ns,
even when their terminal observation arrives in a later phase.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Sequence


MAX_ROWS = 1_000_000
MAX_ID_LENGTH = 128
PHASE_NAMES = ("before", "during", "after")


@dataclass(frozen=True)
class Board:
    """A board selected for this comparison; identity is guild scoped."""

    guild_id: str
    board_id: str


@dataclass(frozen=True)
class Phase:
    """A named half-open interval on the caller's common integer timeline."""

    name: str
    start_ns: int
    end_ns: int


@dataclass(frozen=True)
class Observation:
    """One explicit offer and its optional terminal completion observation."""

    guild_id: str
    board_id: str
    offered_ns: int
    completed_ns: int | None = None
    succeeded: bool | None = None


def _identifier(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value or len(value) > MAX_ID_LENGTH:
        raise ValueError(f"invalid {field}")
    return value


def _timestamp(value: Any, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"invalid {field}")
    return value


def _nearest_rank(values: list[float], percentile: int) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[math.ceil(percentile * len(ordered) / 100) - 1]


def summarize_board_skew(
    observations: Sequence[Observation],
    *,
    busy_board: Board,
    control_boards: Sequence[Board],
    phases: Sequence[Phase],
) -> dict[str, Any]:
    """Summarize per-board offers, completions and successful latency by phase.

    ``phases`` must provide contiguous ``before``, ``during`` and ``after``
    half-open intervals. The explicitly supplied ``during`` interval is the
    pressure interval. Every offer is assigned using its offer timestamp;
    missing completions and inactive controls are retained as evidence gaps.
    """
    if not isinstance(busy_board, Board):
        raise ValueError("invalid busy_board")
    boards_in = [busy_board, *control_boards]
    if not control_boards or any(not isinstance(board, Board) for board in boards_in):
        raise ValueError("at least one valid control board is required")
    board_keys: list[tuple[str, str]] = []
    for board in boards_in:
        key = (_identifier(board.guild_id, "guild_id"), _identifier(board.board_id, "board_id"))
        if key in board_keys:
            raise ValueError("duplicate scoped board")
        board_keys.append(key)
    busy_key = board_keys[0]
    controls = board_keys[1:]
    if not any(guild == busy_key[0] for guild, _ in controls):
        raise ValueError("a same-guild control board is required")
    if not any(guild != busy_key[0] for guild, _ in controls):
        raise ValueError("a different-guild control board is required")

    if not isinstance(phases, (list, tuple)) or len(phases) != 3:
        raise ValueError("exactly three phases are required")
    by_name: dict[str, Phase] = {}
    for phase in phases:
        if not isinstance(phase, Phase) or phase.name not in PHASE_NAMES:
            raise ValueError("invalid phase")
        if phase.name in by_name:
            raise ValueError("duplicate phase")
        start = _timestamp(phase.start_ns, f"{phase.name}.start_ns")
        end = _timestamp(phase.end_ns, f"{phase.name}.end_ns")
        if end <= start:
            raise ValueError("phase must have positive duration")
        by_name[phase.name] = phase
    if set(by_name) != set(PHASE_NAMES):
        raise ValueError("phases must be before, during and after")
    ordered_phases = [by_name[name] for name in PHASE_NAMES]
    for previous, current in zip(ordered_phases, ordered_phases[1:]):
        if current.start_ns < previous.end_ns:
            raise ValueError("phases overlap")
        if current.start_ns != previous.end_ns:
            raise ValueError("phases must be contiguous")

    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_ROWS:
        raise ValueError("invalid observations")
    selected = set(board_keys)
    phase_rows: dict[str, dict[tuple[str, str], list[Observation]]] = {
        phase.name: {key: [] for key in board_keys} for phase in ordered_phases
    }
    for index, row in enumerate(observations):
        if not isinstance(row, Observation):
            raise ValueError(f"observation {index} must be an Observation")
        key = (_identifier(row.guild_id, "guild_id"), _identifier(row.board_id, "board_id"))
        offered = _timestamp(row.offered_ns, "offered_ns")
        if key not in selected:
            continue
        if row.completed_ns is None:
            if row.succeeded is not None:
                raise ValueError("incomplete observation cannot have succeeded value")
        else:
            completed = _timestamp(row.completed_ns, "completed_ns")
            if completed < offered:
                raise ValueError("completion precedes offer")
            if not isinstance(row.succeeded, bool):
                raise ValueError("completed observation requires boolean succeeded")
        assigned = next((p for p in ordered_phases if p.start_ns <= offered < p.end_ns), None)
        if assigned is None:
            raise ValueError("selected offer is outside the supplied phases")
        phase_rows[assigned.name][key].append(row)

    def counts(rows: list[Observation]) -> dict[str, Any]:
        completed = [row for row in rows if row.completed_ns is not None]
        successes = [row for row in completed if row.succeeded is True]
        latencies = [((row.completed_ns - row.offered_ns) / 1_000_000) for row in successes]
        gaps = []
        if not rows:
            gaps.append("idle_no_offers")
        if len(completed) < len(rows):
            gaps.append("incomplete_offers")
        if not successes:
            gaps.append("no_success_latency_samples")
        return {
            "offered": len(rows),
            "completed": len(completed),
            "successful": len(successes),
            "incomplete": len(rows) - len(completed),
            "success_latency_ms": {
                "sample_count": len(latencies),
                "p50": _nearest_rank(latencies, 50),
                "p95": _nearest_rank(latencies, 95),
            },
            "evidence_gaps": gaps,
        }

    output_phases: dict[str, Any] = {}
    for phase in ordered_phases:
        per_board = []
        for key in board_keys:
            per_board.append({
                "board": {"guild_id": key[0], "board_id": key[1]},
                **counts(phase_rows[phase.name][key]),
            })
        all_rows = [row for key in board_keys for row in phase_rows[phase.name][key]]
        output_phases[phase.name] = {
            "interval_ns": {"start": phase.start_ns, "end": phase.end_ns, "boundary": "half-open"},
            "pressure_interval": phase.name == "during",
            "boards": per_board,
            "aggregate": counts(all_rows),
        }
    return {
        "evidence_class": "fixture",
        "busy_board": {"guild_id": busy_key[0], "board_id": busy_key[1]},
        "control_boards": [
            {"guild_id": guild, "board_id": board, "guild_relation":
             "same_guild" if guild == busy_key[0] else "different_guild"}
            for guild, board in controls
        ],
        "offers_attributed_by": "offered_ns",
        "latency_definition": "successful completion minus offer time, milliseconds",
        "phases": output_phases,
        "causation_inferred": False,
        "fairness_threshold_applied": False,
        "traffic_generated": False,
    }
