"""Account for overlap in offline, independently timestamped T11 restore stages.

This module only summarizes supplied intervals. It does not perform restoration,
select recovery points, or alter the separate RTO verdict.
"""

from dataclasses import dataclass


STAGES = ("assets", "database", "handoff", "replay", "verification")
STATUSES = frozenset(("complete", "interrupted", "unmeasured"))
MAX_MS = 2**63 - 1


@dataclass(frozen=True)
class Interval:
    """One stage attempt on a named clock domain.

    ``interrupted`` attempts may have either or both endpoints missing. An
    ``unmeasured`` attempt has neither endpoint. Only attempts with both
    endpoints contribute to measured duration totals.
    """

    stage: str
    start_ms: int | None
    end_ms: int | None
    clock_id: str
    status: str = "complete"


@dataclass(frozen=True)
class Breakdown:
    elapsed_ms: int | None
    accounted_ms: int
    overlap_ms: int
    stage_ms: dict[str, int]
    unique_ms: dict[str, int]
    uncovered_intervals: tuple[tuple[int, int], ...] | None
    uncovered_ms: int | None
    incomplete_stages: tuple[str, ...]
    stage_status: dict[str, str]


def _valid_ms(value: object, *, allow_none: bool = False) -> bool:
    if value is None:
        return allow_none
    return type(value) is int and 0 <= value <= MAX_MS


def _valid_clock(value: object) -> bool:
    return (type(value) is str and 0 < len(value) <= 256
            and value.strip() == value)


def _validate_interval(interval: Interval) -> None:
    if not isinstance(interval, Interval):
        raise ValueError("each stage interval must be an Interval")
    if interval.stage not in STAGES:
        raise ValueError(f"unsupported stage: {interval.stage}")
    if type(interval.status) is not str or interval.status not in STATUSES:
        raise ValueError("invalid stage status")
    if not _valid_clock(interval.clock_id):
        raise ValueError("invalid stage clock")
    if (not _valid_ms(interval.start_ms, allow_none=True)
            or not _valid_ms(interval.end_ms, allow_none=True)):
        raise ValueError("stage timestamps must be nonnegative integer milliseconds")
    if interval.status == "complete" and (interval.start_ms is None or interval.end_ms is None):
        raise ValueError("complete stage requires both timestamps")
    if interval.status == "unmeasured" and (interval.start_ms is not None or interval.end_ms is not None):
        raise ValueError("unmeasured stage cannot have timestamps")
    if (interval.start_ms is not None and interval.end_ms is not None
            and interval.end_ms < interval.start_ms):
        raise ValueError("stage finish precedes its start")


def summarize(start_ms: int, finish_ms: int | None, clock_id: str,
              intervals: tuple[Interval, ...]) -> Breakdown:
    """Partition elapsed trial wall time into unique, overlapping and uncovered.

    Intervals sharing a stage name (for example sequential retries) are treated
    as one active stage in each partition. A missing trial finish keeps elapsed
    and uncovered totals unknown; only bounded observed intervals are counted.
    Gaps are labeled uncovered because no stage interval accounts for them,
    without inferring whether the system or operators were idle.
    """

    if not _valid_ms(start_ms):
        raise ValueError("trial start must be a nonnegative integer millisecond")
    if not _valid_ms(finish_ms, allow_none=True):
        raise ValueError("trial finish must be a nonnegative integer millisecond")
    if not _valid_clock(clock_id):
        raise ValueError("invalid trial clock")
    if finish_ms is not None and finish_ms < start_ms:
        raise ValueError("trial finish precedes its start")
    if not isinstance(intervals, tuple):
        raise ValueError("intervals must be a tuple")

    for interval in intervals:
        _validate_interval(interval)
        if interval.clock_id != clock_id:
            raise ValueError("incompatible stage clock domains")
        for timestamp in (interval.start_ms, interval.end_ms):
            if timestamp is None:
                continue
            if timestamp < start_ms:
                raise ValueError("stage timestamp outside trial")
            if finish_ms is not None and timestamp > finish_ms:
                raise ValueError("stage timestamp outside trial")

    stage_ms = {name: 0 for name in STAGES}
    unique_ms = {name: 0 for name in STAGES}
    status_by_stage: dict[str, list[str]] = {name: [] for name in STAGES}
    measured: list[tuple[str, int, int]] = []
    for interval in intervals:
        status_by_stage[interval.stage].append(interval.status)
        if interval.start_ms is not None and interval.end_ms is not None:
            measured.append((interval.stage, interval.start_ms, interval.end_ms))

    # Build per-stage start/end events once. Rescanning all intervals for every
    # boundary is quadratic for large rehearsal records; this sweep is O(n log n)
    # for sorting and O(n) for event processing.
    events: dict[int, dict[str, int]] = {}
    boundaries = {start_ms}
    if finish_ms is not None:
        boundaries.add(finish_ms)
    for name, left, right in measured:
        boundaries.add(left)
        boundaries.add(right)
        if left < right:
            at_start = events.setdefault(left, {})
            at_start[name] = at_start.get(name, 0) + 1
            at_end = events.setdefault(right, {})
            at_end[name] = at_end.get(name, 0) - 1
    ordered = sorted(boundaries)

    accounted_ms = 0
    overlap_ms = 0
    uncovered: list[tuple[int, int]] = []
    active_counts = {name: 0 for name in STAGES}
    for left, right in zip(ordered, ordered[1:]):
        for name, change in events.get(left, {}).items():
            active_counts[name] += change
        active = {name for name, count in active_counts.items() if count > 0}
        if left == right:
            continue
        duration = right - left
        if active:
            accounted_ms += duration
            for name in active:
                stage_ms[name] += duration
            if len(active) == 1:
                unique_ms[next(iter(active))] += duration
            else:
                overlap_ms += duration
        elif finish_ms is not None and start_ms <= left and right <= finish_ms:
            if uncovered and uncovered[-1][1] == left:
                uncovered[-1] = (uncovered[-1][0], right)
            else:
                uncovered.append((left, right))

    # A zero-length trial still has known zero accounted and uncovered time.
    elapsed_ms = None if finish_ms is None else finish_ms - start_ms
    uncovered_intervals = None if finish_ms is None else tuple(uncovered)
    uncovered_ms = None if finish_ms is None else sum(end - begin for begin, end in uncovered)
    statuses = {
        name: ("interrupted" if "interrupted" in values else
               "unmeasured" if "unmeasured" in values else
               "complete" if values else "not_supplied")
        for name, values in status_by_stage.items()
    }
    incomplete = tuple(name for name in STAGES
                       if statuses[name] in ("interrupted", "unmeasured"))
    return Breakdown(elapsed_ms, accounted_ms, overlap_ms, stage_ms, unique_ms,
                     uncovered_intervals, uncovered_ms, incomplete, statuses)
