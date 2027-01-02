"""Account synthetic offered, started and completed payload throughput."""

from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from dataclasses import dataclass
from typing import Iterable, Sequence

from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000
MAX_WINDOWS = 10_000
SUCCESS = "succeeded"


@dataclass(frozen=True)
class TimedObservation:
    """One timed observation referring to the exact scheduled Offer."""

    offer: Offer
    timestamp_ns: int
    outcome: str


def _integer(value: object, field: str, *, minimum: int = 0) -> int:
    if type(value) is not int or value < minimum:
        raise ValueError(f"invalid {field}")
    return value


def _offer(value: object, field: str) -> Offer:
    if type(value) is not Offer:
        raise ValueError(f"invalid {field}")
    for name in (
        "deadline_ns",
        "guild_index",
        "board_index",
        "editor_index",
        "sequence",
        "payload_bytes",
    ):
        _integer(getattr(value, name), f"{field}.{name}")
    if not isinstance(value.operation, str) or not value.operation:
        raise ValueError(f"invalid {field}.operation")
    return value


def _identity(value: Offer) -> tuple[int, int, int, int]:
    """Scheduled identity includes every tenant/editor scope and local sequence."""
    return value.guild_index, value.board_index, value.editor_index, value.sequence


def _window(value: object, field: str) -> tuple[int, int]:
    if not isinstance(value, (tuple, list)) or len(value) != 2:
        raise ValueError(f"invalid {field}")
    start = _integer(value[0], f"{field}.start_ns")
    end = _integer(value[1], f"{field}.end_ns")
    if end <= start:
        raise ValueError(f"invalid {field}")
    return start, end


def _windows(value: object) -> tuple[tuple[int, int], ...]:
    if not isinstance(value, (tuple, list)) or not value or len(value) > MAX_WINDOWS:
        raise ValueError("invalid windows")
    result = tuple(_window(item, "window") for item in value)
    if any(result[index][0] < result[index - 1][1] for index in range(1, len(result))):
        raise ValueError("windows must be ordered and non-overlapping")
    return result


def _observations(rows: Iterable[TimedObservation], field: str) -> dict[tuple[int, int, int, int], TimedObservation]:
    result: dict[tuple[int, int, int, int], TimedObservation] = {}
    try:
        iterator = iter(rows)
    except TypeError:
        raise ValueError(f"invalid {field}") from None
    for index, row in enumerate(iterator, start=1):
        if index > MAX_ROWS:
            raise ValueError(f"too many {field}")
        if type(row) is not TimedObservation:
            raise ValueError(f"invalid {field} observation")
        item = _offer(row.offer, f"{field}.offer")
        _integer(row.timestamp_ns, f"{field}.timestamp_ns")
        if not isinstance(row.outcome, str) or not row.outcome:
            raise ValueError(f"invalid {field} outcome")
        identity = _identity(item)
        if identity in result:
            raise ValueError(f"duplicate {field} observation")
        result[identity] = row
    return result


def _empty_bucket(start: int, end: int) -> dict[str, object]:
    return {
        "start_ns": start,
        "end_ns": end,
        "duration_ns": end - start,
        "offered": {"count": 0, "payload_bytes": 0},
        "started": {"count": 0, "payload_bytes": 0},
        "completed": {"count": 0, "payload_bytes": 0},
        "completion_outcomes": {},
    }


def _bucket_index(buckets: Sequence[dict[str, object]], starts: Sequence[int], at: int) -> int | None:
    index = bisect_right(starts, at) - 1
    if index >= 0 and at < buckets[index]["end_ns"]:
        return index
    return None


def _add(bucket: dict[str, object], stage: str, size: int) -> None:
    tally = bucket[stage]
    tally["count"] += 1
    tally["payload_bytes"] += size


def measure_payload_throughput(
    schedule: Iterable[Offer],
    starts: Iterable[TimedObservation],
    completions: Iterable[TimedObservation],
    windows: Sequence[tuple[int, int]],
    drain_window: tuple[int, int],
) -> dict[str, object]:
    """Measure exact payload bytes in caller-supplied half-open time windows.

    Offer deadlines timestamp offered work. Start and completion observations
    use their own timestamps. Only ``outcome == "succeeded"`` contributes to
    successful completion bytes; other completion outcomes remain counted by
    name. Drain is a separate interval and cannot overlap the steady windows.
    The schedule is consumed once and is never materialized. Observation input
    is capped at ``MAX_ROWS`` per stage; payload bytes are never allocated.
    """
    steady = _windows(windows)
    drain = _window(drain_window, "drain")
    if any(drain[0] < end and start < drain[1] for start, end in steady):
        raise ValueError("drain must not overlap windows")
    if drain[0] < steady[-1][1]:
        raise ValueError("drain must follow windows")
    start_rows = _observations(starts, "start")
    completion_rows = _observations(completions, "completion")
    all_windows = steady + (drain,)
    buckets = [_empty_bucket(start, end) for start, end in all_windows]
    window_starts = tuple(start for start, _ in all_windows)

    seen: set[tuple[int, int, int, int]] = set()
    schedule_count = 0
    scheduled_payload_bytes = 0
    unmatched_starts = 0
    unmatched_completions = 0
    completion_outcomes: Counter[str] = Counter()
    unmatched_completion_outcomes: Counter[str] = Counter()
    try:
        iterator = iter(schedule)
    except TypeError:
        raise ValueError("invalid schedule") from None
    for raw_offer in iterator:
        schedule_count += 1
        if schedule_count > MAX_ROWS:
            raise ValueError("too many scheduled offers")
        item = _offer(raw_offer, "scheduled offer")
        identity = _identity(item)
        if identity in seen:
            raise ValueError("duplicate scheduled identity")
        seen.add(identity)
        scheduled_payload_bytes += item.payload_bytes
        index = _bucket_index(buckets, window_starts, item.deadline_ns)
        if index is not None:
            _add(buckets[index], "offered", item.payload_bytes)

        start_observation = start_rows.pop(identity, None)
        if start_observation is not None:
            if start_observation.offer == item:
                index = _bucket_index(buckets, window_starts, start_observation.timestamp_ns)
                if index is not None:
                    _add(buckets[index], "started", item.payload_bytes)
            else:
                unmatched_starts += 1

        completion = completion_rows.pop(identity, None)
        if completion is not None:
            if completion.offer != item:
                unmatched_completions += 1
                unmatched_completion_outcomes[completion.outcome] += 1
                continue
            completion_outcomes[completion.outcome] += 1
            index = _bucket_index(buckets, window_starts, completion.timestamp_ns)
            if index is not None:
                bucket = buckets[index]
                bucket["completion_outcomes"][completion.outcome] = (
                    bucket["completion_outcomes"].get(completion.outcome, 0) + 1
                )
                if completion.outcome == SUCCESS:
                    _add(bucket, "completed", item.payload_bytes)

    unmatched_starts += len(start_rows)
    unmatched_completions += len(completion_rows)
    unmatched_completion_outcomes.update(row.outcome for row in completion_rows.values())
    for bucket in buckets:
        bucket["completion_outcomes"] = dict(sorted(bucket["completion_outcomes"].items()))
    return {
        "windows": buckets[:-1],
        "drain": buckets[-1],
        "scheduled_offers": schedule_count,
        "scheduled_payload_bytes": scheduled_payload_bytes,
        "completion_outcomes": dict(sorted(completion_outcomes.items())),
        "unmatched": {"starts": unmatched_starts, "completions": unmatched_completions},
        "unmatched_completion_outcomes": dict(sorted(unmatched_completion_outcomes.items())),
        "success_outcome": SUCCESS,
        "payload_source": "scheduled payload_bytes",
    }
