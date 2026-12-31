"""Measure gaps in successful service while synthetic board demand is live.

This offline reducer consumes the bounded observations used by
``t12_load_statistics``. Board identity is supplied separately as compact
integer indices, scoped by guild, and never inferred from payload data.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import math
from collections.abc import Mapping

from scripts.verification.t12_load_statistics import Observation, OUTCOMES


MAX_BOARDS = 4096
MAX_ID_INDEX = 2**31 - 1


@dataclass(frozen=True, order=True)
class BoardKey:
    """A board index within a guild index; board indices may repeat by guild."""

    guild_index: int
    board_index: int


@dataclass(frozen=True)
class BoardObservation:
    """Associate one load-statistics observation with its registered board."""

    identity: BoardKey
    observation: Observation


def _timestamp(name: str, value: object) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def _identity(key: object, label: str) -> None:
    if not isinstance(key, BoardKey):
        raise ValueError(f"{label} must be a BoardKey")
    for name, value in (("guild_index", key.guild_index), ("board_index", key.board_index)):
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_ID_INDEX:
            raise ValueError(f"{label} {name} is outside the bounded integer range")


def summarize_unserved_time(
    records: list[BoardObservation] | tuple[BoardObservation, ...],
    *,
    boards: list[BoardKey] | tuple[BoardKey, ...],
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
) -> dict[str, object]:
    """Summarize per-board unserved intervals in the steady observation window.

    An offer creates demand and any terminal completion removes it. A success
    ends the current unserved interval even when demand remains; a failed
    completion is counted but only ends an interval when it drains demand.
    Open intervals end at the cutoff and carry ``end_reason='cutoff'``.
    """
    for name, value in (("run_started_at", run_started_at),
                        ("warmup_ended_at", warmup_ended_at),
                        ("run_ended_at", run_ended_at)):
        _timestamp(name, value)
    if not run_started_at <= warmup_ended_at <= run_ended_at:
        raise ValueError("run timestamps must satisfy start <= warmup end <= run end")
    if not isinstance(boards, (list, tuple)) or len(boards) > MAX_BOARDS:
        raise ValueError("board identities are bounded to 4096")
    if not isinstance(records, (list, tuple)):
        raise ValueError("records must be a bounded sequence")
    registered: set[BoardKey] = set()
    for index, key in enumerate(boards):
        _identity(key, f"board {index}")
        if key in registered:
            raise ValueError(f"duplicate board identity at index {index}")
        registered.add(key)

    grouped: dict[BoardKey, list[Observation]] = {key: [] for key in registered}
    for index, record in enumerate(records):
        if not isinstance(record, BoardObservation):
            raise ValueError(f"record {index} must be a BoardObservation")
        _identity(record.identity, f"record {index} identity")
        if record.identity not in registered:
            raise ValueError(f"record {index} identity is not registered")
        item = record.observation
        if not isinstance(item, Observation):
            raise ValueError(f"record {index} observation must be an Observation")
        for field, stamp in (("offered_at", item.offered_at), ("started_at", item.started_at),
                             ("completed_at", item.completed_at)):
            if stamp is not None:
                _timestamp(f"record {index} {field}", stamp)
        if not run_started_at <= item.offered_at <= run_ended_at:
            raise ValueError(f"record {index} offered_at is outside the run")
        if item.started_at is not None and not item.offered_at <= item.started_at <= run_ended_at:
            raise ValueError(f"record {index} started_at is out of order")
        if item.completed_at is not None:
            if item.started_at is None or not item.started_at <= item.completed_at <= run_ended_at:
                raise ValueError(f"record {index} completed_at is out of order")
            if item.outcome not in OUTCOMES:
                raise ValueError(f"record {index} completed outcome is invalid")
        elif item.outcome is not None:
            raise ValueError(f"record {index} unfinished outcome is invalid")
        if not isinstance(item.metrics_ms, Mapping):
            raise ValueError(f"record {index} metrics_ms must be a mapping")
        for metric, value in item.metrics_ms.items():
            if not isinstance(metric, str) or not metric:
                raise ValueError(f"record {index} metric name is invalid")
            if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))
                                      or not math.isfinite(value) or value < 0):
                raise ValueError(f"record {index} metric value is invalid")
        grouped[record.identity].append(item)

    steady_seconds = (run_ended_at - warmup_ended_at).total_seconds()
    output: list[dict[str, object]] = []
    for key in sorted(registered):
        items = grouped[key]
        demand = sum(item.offered_at < warmup_ended_at and
                     (item.completed_at is None or item.completed_at >= warmup_ended_at)
                     for item in items)
        carryover = demand
        active_start = warmup_ended_at if demand else None
        interval_failures = 0
        intervals: list[dict[str, object]] = []
        busy_start = warmup_ended_at if demand else None
        busy_seconds = 0.0
        failed_total = 0
        successes = 0
        events: dict[datetime, dict[str, int]] = {}
        for item in items:
            if item.offered_at >= warmup_ended_at:
                events.setdefault(item.offered_at, {"offers": 0, "successes": 0, "failures": 0,
                                                    "completions": 0})["offers"] += 1
            if item.completed_at is not None and item.completed_at >= warmup_ended_at:
                event = events.setdefault(item.completed_at, {"offers": 0, "successes": 0,
                                                               "failures": 0, "completions": 0})
                event["completions"] += 1
                if item.outcome == "success":
                    event["successes"] += 1
                    successes += 1
                else:
                    event["failures"] += 1
                    failed_total += 1

        def close_interval(end: datetime, reason: str) -> None:
            nonlocal active_start, interval_failures
            if active_start is not None and end > active_start:
                intervals.append({
                    "start_seconds": (active_start - warmup_ended_at).total_seconds(),
                    "end_seconds": (end - warmup_ended_at).total_seconds(),
                    "duration_seconds": (end - active_start).total_seconds(),
                    "end_reason": reason,
                    "failed_completions": interval_failures,
                })
            active_start = None
            interval_failures = 0

        for timestamp in sorted(events):
            event = events[timestamp]
            had_demand = demand > 0
            demand += event["offers"] - event["completions"]
            if demand < 0:
                raise ValueError("record completion exceeds board demand")
            if had_demand and busy_start is not None and demand == 0:
                busy_seconds += (timestamp - busy_start).total_seconds()
                busy_start = None
            elif not had_demand and demand > 0:
                busy_start = timestamp

            if active_start is not None:
                interval_failures += event["failures"]
            if event["successes"]:
                close_interval(timestamp, "success")
                if demand > 0:
                    active_start = timestamp
            elif active_start is not None and demand == 0:
                close_interval(timestamp, "demand_drained")
            elif active_start is None and demand > 0:
                active_start = timestamp

        cutoff_unfinished = demand > 0
        if cutoff_unfinished:
            if busy_start is not None:
                busy_seconds += (run_ended_at - busy_start).total_seconds()
            close_interval(run_ended_at, "cutoff")
        idle_seconds = steady_seconds - busy_seconds
        output.append({
            "identity": [key.guild_index, key.board_index],
            "unserved_seconds": sum(interval["duration_seconds"] for interval in intervals),
            "idle_seconds": idle_seconds,
            "carryover_at_start": carryover,
            "successful_completions": successes,
            "failed_completions": failed_total,
            "unfinished_at_cutoff": cutoff_unfinished,
            "intervals": intervals,
        })
    return {"steady_interval_seconds": steady_seconds, "boards": output}
