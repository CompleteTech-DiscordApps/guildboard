"""Separate generator-pause overlap from other scheduled-start delay.

This is diagnostic interval accounting only. It neither modifies reported
journey latency nor asserts that a coincident generator pause caused delay.
"""

from __future__ import annotations

from collections.abc import Mapping

try:
    from .t12_offered_schedule import Offer
except ImportError:  # direct execution with scripts/verification on sys.path
    from t12_offered_schedule import Offer


def _intervals(values: object, label: str) -> list[tuple[int, int]]:
    if not isinstance(values, (list, tuple)):
        raise ValueError(f"{label} intervals must be a list or tuple")
    checked: list[tuple[int, int]] = []
    for interval in values:
        if (not isinstance(interval, (list, tuple)) or len(interval) != 2
                or type(interval[0]) is not int or type(interval[1]) is not int
                or interval[0] < 0 or interval[1] <= interval[0]):
            raise ValueError(f"invalid {label} interval")
        checked.append((interval[0], interval[1]))
    return _merge(checked)


def _merge(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    merged: list[tuple[int, int]] = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _overlap(start: int, end: int, intervals: list[tuple[int, int]]) -> int:
    return sum(max(0, min(end, right) - max(start, left))
               for left, right in intervals)


def _offer_data(offer: Offer) -> dict[str, object]:
    return {
        "deadline_ns": offer.deadline_ns,
        "guild_index": offer.guild_index,
        "board_index": offer.board_index,
        "editor_index": offer.editor_index,
        "sequence": offer.sequence,
        "operation": offer.operation,
        "payload_bytes": offer.payload_bytes,
    }


def summarize_generator_pauses(
    offers: list[Offer] | tuple[Offer, ...],
    started_at_ns: Mapping[Offer, int],
    pause_intervals: list[tuple[int, int]] | tuple[tuple[int, int], ...],
    monitoring_intervals: list[tuple[int, int]] | tuple[tuple[int, int], ...],
    *,
    observation_cutoff_ns: int,
) -> dict[str, object]:
    """Account deadline-to-start spans against pause and monitoring intervals.

    All intervals are half-open monotonic nanosecond ranges. Offers must have
    deadlines no later than the explicit observation cutoff. A missing start
    remains an ``unstarted`` row; it is never converted to a latency sample.
    Monitoring gaps remain separate from observed unpaused time.
    """
    if type(observation_cutoff_ns) is not int or observation_cutoff_ns < 0:
        raise ValueError("invalid observation cutoff")
    if not isinstance(offers, (list, tuple)):
        raise ValueError("offers must be a list or tuple")
    if not isinstance(started_at_ns, Mapping):
        raise ValueError("start observations must be a mapping")

    offer_set: set[Offer] = set()
    for item in offers:
        if not isinstance(item, Offer) or item in offer_set:
            raise ValueError("invalid or duplicate offer")
        if (type(item.deadline_ns) is not int or item.deadline_ns < 0
                or item.deadline_ns > observation_cutoff_ns):
            raise ValueError("offer deadline outside observation range")
        offer_set.add(item)

    pauses = _intervals(pause_intervals, "pause")
    monitoring = _intervals(monitoring_intervals, "monitoring")
    if any(right > observation_cutoff_ns for _, right in pauses + monitoring):
        raise ValueError("interval extends beyond observation cutoff")
    for left, right in pauses:
        if _overlap(left, right, monitoring) != right - left:
            raise ValueError("pause interval is outside monitored time")

    starts: dict[Offer, int] = {}
    for item, started in started_at_ns.items():
        if item not in offer_set or type(started) is not int:
            raise ValueError("unmatched offer start or invalid clock value")
        if started < item.deadline_ns or started > observation_cutoff_ns:
            raise ValueError("offer start outside observation range")
        starts[item] = started

    def order(item: Offer) -> tuple[int, int, int, int, int]:
        return (item.deadline_ns, item.guild_index, item.board_index,
                item.editor_index, item.sequence)

    started_rows: list[dict[str, object]] = []
    unstarted_rows: list[dict[str, object]] = []
    for item in sorted(offer_set, key=order):
        deadline = item.deadline_ns
        if item not in starts:
            unstarted_rows.append({
                "offer": _offer_data(item),
                "observation_cutoff_ns": observation_cutoff_ns,
                "elapsed_since_deadline_ns": observation_cutoff_ns - deadline,
            })
            continue

        started = starts[item]
        delay = started - deadline
        pause_covered = _overlap(deadline, started, pauses)
        monitored = _overlap(deadline, started, monitoring)
        known_unpaused = monitored - pause_covered
        started_rows.append({
            "offer": _offer_data(item),
            "started_at_ns": started,
            "delay_ns": delay,
            "pause_covered_ns": pause_covered,
            "known_unpaused_ns": known_unpaused,
            "monitoring_gap_ns": delay - monitored,
        })

    return {
        "observation_cutoff_ns": observation_cutoff_ns,
        "started": started_rows,
        "unstarted": unstarted_rows,
    }
