"""Compute capacity-threshold exposure from synthetic or supplied gauge samples.

Times and durations use the caller's integer time unit. Each sample is a
point observation that remains usable until the next observation for its
resource/component, its maximum age, or a process reset, whichever comes
first. The requested interval is half-open: [start, end).
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping


_CATEGORIES = ("above", "at", "below", "unknown")


def _integer(value: object, field: str, *, minimum: int = 0) -> int:
    if type(value) is not int or value < minimum:
        raise ValueError(f"invalid {field}")
    return value


def compute_capacity_exposure(
    samples: Iterable[Mapping[str, object]],
    start: int,
    end: int,
    ratio: tuple[int, int],
    max_sample_age: int,
) -> dict[tuple[str, str], dict[str, int]]:
    """Return integer durations by resource/component and threshold category.

    Each sample has ``resource``, ``component``, ``timestamp``, ``used``,
    ``available`` and ``process_id`` fields. Duplicate observations for one
    resource/component at the same timestamp are ambiguous and rejected.
    ``ratio`` is a positive ``(numerator, denominator)`` threshold. Exact
    cross multiplication avoids floating point rounding and overflow concerns.
    """
    start = _integer(start, "start")
    end = _integer(end, "end")
    max_sample_age = _integer(max_sample_age, "maximum sample age", minimum=1)
    if end <= start:
        raise ValueError("interval must be nonempty")
    if (not isinstance(ratio, tuple) or len(ratio) != 2
            or type(ratio[0]) is not int or type(ratio[1]) is not int
            or ratio[0] <= 0 or ratio[1] <= 0):
        raise ValueError("invalid ratio")
    numerator, denominator = ratio

    grouped: dict[tuple[str, str], list[tuple[int, int, int, object]]] = defaultdict(list)
    for sample in samples:
        if not isinstance(sample, Mapping):
            raise ValueError("invalid sample")
        resource = sample.get("resource")
        component = sample.get("component")
        process_id = sample.get("process_id")
        if (not isinstance(resource, str) or not resource
                or not isinstance(component, str) or not component
                or not ((isinstance(process_id, str) and process_id)
                        or (type(process_id) is int and process_id >= 0))):
            raise ValueError("invalid sample identity")
        timestamp = _integer(sample.get("timestamp"), "timestamp")
        used = _integer(sample.get("used"), "used value")
        available = _integer(sample.get("available"), "available value")
        grouped[(resource, component)].append((timestamp, used, available, process_id))

    result: dict[tuple[str, str], dict[str, int]] = {}
    for key, observations in grouped.items():
        observations.sort(key=lambda observation: observation[0])
        if any(left[0] == right[0] for left, right in zip(observations, observations[1:])):
            raise ValueError("duplicate sample timestamp for resource/component")

        totals = {category: 0 for category in _CATEGORIES}
        cursor = start
        for index, (timestamp, used, available, _process_id) in enumerate(observations):
            next_timestamp = observations[index + 1][0] if index + 1 < len(observations) else end
            left = max(start, timestamp)
            right = min(end, timestamp + max_sample_age, next_timestamp)
            if left >= right:
                continue
            if left > cursor:
                totals["unknown"] += left - cursor
            # Every next observation ends this sample's interval. That also
            # fences process resets without carrying the prior process forward.
            comparison = used * denominator - available * numerator
            category = "above" if comparison > 0 else "below" if comparison < 0 else "at"
            totals[category] += right - left
            cursor = max(cursor, right)
        if cursor < end:
            totals["unknown"] += end - cursor
        # Samples entirely outside the interval still produce full unknown time.
        if not observations:
            totals["unknown"] = end - start
        result[key] = totals

    for totals in result.values():
        assert sum(totals.values()) == end - start
    return result
