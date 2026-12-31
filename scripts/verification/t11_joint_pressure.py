"""Compute coincident resource pressure from point-in-time gauge samples.

Samples remain usable until the next observation for their resource and
component, their maximum age, or a process reset. Results cover the common
half-open interval [start, end) and retain partial signal coverage.
"""

from bisect import bisect_right
from collections import defaultdict
from collections.abc import Iterable, Mapping


_RESOURCES = ("cpu", "memory", "disk")


def _integer(value: object, field: str, *, minimum: int = 0) -> int:
    if type(value) is not int or value < minimum:
        raise ValueError(f"invalid {field}")
    return value


def _valid_ratio(value: object) -> bool:
    return (isinstance(value, tuple) and len(value) == 2
            and type(value[0]) is int and type(value[1]) is int
            and value[0] > 0 and value[1] > 0)


def compute_joint_pressure_exposure(
    samples: Iterable[Mapping[str, object]],
    start: int,
    end: int,
    ratios: Mapping[str, tuple[int, int]],
    max_sample_age: int,
) -> dict[tuple[str, tuple[str, ...], tuple[str, ...], tuple[str, ...]], int]:
    """Return durations grouped by component, known high resources and unknowns.

    ``ratios`` must provide a positive ``(numerator, denominator)`` pressure
    threshold for each of ``cpu``, ``memory`` and ``disk``. Each sample has
    ``resource``, ``component``, ``timestamp``, ``used``, ``available`` and
    ``process_id`` fields, as in :func:`t11_capacity_exposure`.

    The result key is ``(component, above_resources, at_resources, unknown_resources)``.
    Resource tuples use stable CPU, memory, disk order. A resource is high only
    when ``used / available`` is strictly greater than its configured ratio;
    equality is not high. Missing, expired, and reset-fenced signals are
    unknown. Every component represented by an input sample has durations
    summing to ``end - start``.
    """
    start = _integer(start, "start")
    end = _integer(end, "end")
    max_sample_age = _integer(max_sample_age, "maximum sample age", minimum=1)
    if end <= start:
        raise ValueError("interval must be nonempty")
    if not isinstance(ratios, Mapping) or set(ratios) != set(_RESOURCES):
        raise ValueError("ratios must define cpu, memory and disk")
    if any(not _valid_ratio(ratios[name]) for name in _RESOURCES):
        raise ValueError("invalid ratio")

    grouped: dict[tuple[str, str], list[tuple[int, int, int, object]]] = defaultdict(list)
    components: set[str] = set()
    for sample in samples:
        if not isinstance(sample, Mapping):
            raise ValueError("invalid sample")
        resource = sample.get("resource")
        component = sample.get("component")
        process_id = sample.get("process_id")
        if (resource not in _RESOURCES or not isinstance(component, str) or not component
                or not ((isinstance(process_id, str) and process_id)
                        or (type(process_id) is int and process_id >= 0))):
            raise ValueError("invalid sample identity")
        timestamp = _integer(sample.get("timestamp"), "timestamp")
        used = _integer(sample.get("used"), "used value")
        available = _integer(sample.get("available"), "available value")
        grouped[(resource, component)].append((timestamp, used, available, process_id))
        components.add(component)

    # Per-resource observations define all state changes. Their timestamps also
    # fence the preceding observation, including when a process id changes.
    ordered: dict[tuple[str, str], list[tuple[int, int, int, object]]] = {}
    boundaries = {start, end}
    for key, observations in grouped.items():
        observations.sort(key=lambda observation: observation[0])
        if any(a[0] == b[0] for a, b in zip(observations, observations[1:])):
            raise ValueError("duplicate sample timestamp for resource/component")
        ordered[key] = observations
        for timestamp, _used, _available, _process_id in observations:
            if start < timestamp < end:
                boundaries.add(timestamp)
            expiry = timestamp + max_sample_age
            if start < expiry < end:
                boundaries.add(expiry)

    points = sorted(boundaries)
    durations: dict[tuple[str, tuple[str, ...], tuple[str, ...], tuple[str, ...]], int] = defaultdict(int)
    for component in sorted(components):
        histories = {resource: ordered.get((resource, component), []) for resource in _RESOURCES}
        times = {resource: [row[0] for row in rows] for resource, rows in histories.items()}
        for left, right in zip(points, points[1:]):
            above: list[str] = []
            at: list[str] = []
            unknown: list[str] = []
            for resource in _RESOURCES:
                rows = histories[resource]
                index = bisect_right(times[resource], left) - 1
                if index < 0:
                    unknown.append(resource)
                    continue
                timestamp, used, available, _process_id = rows[index]
                if left >= timestamp + max_sample_age:
                    unknown.append(resource)
                    continue
                numerator, denominator = ratios[resource]
                comparison = used * denominator - available * numerator
                if comparison > 0:
                    above.append(resource)
                elif comparison == 0:
                    at.append(resource)
            durations[(component, tuple(above), tuple(at), tuple(unknown))] += right - left

    result = dict(durations)
    for component in components:
        assert sum(duration for (name, _above, _at, _unknown), duration in result.items()
                   if name == component) == end - start
    return result
