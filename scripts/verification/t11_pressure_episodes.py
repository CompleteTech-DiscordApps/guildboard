"""Report contiguous intervals where a resource combination is known high.

The report uses the same half-open interval, point-sample validity, strict
threshold ratios, reset boundaries, and maximum sample age as
``t11_joint_pressure``. It summarizes synthetic observations and makes no
production threshold or resizing recommendation.
"""

from bisect import bisect_right
from collections import defaultdict
from collections.abc import Iterable, Mapping

from t11_joint_pressure import _RESOURCES, _integer, _valid_ratio, compute_joint_pressure_exposure


def compute_joint_pressure_episodes(
    samples: Iterable[Mapping[str, object]],
    start: int,
    end: int,
    ratios: Mapping[str, tuple[int, int]],
    max_sample_age: int,
    resources: Iterable[str],
) -> dict[str, dict[str, object]]:
    """Return chronological high episodes and the longest run per component.

    ``resources`` is a nonempty, duplicate-free combination in any order. A
    sample is high only when its resource is known and strictly above its
    configured ratio. Unknown, at-threshold, below-threshold, expired, reset,
    or absent observations break continuity. Episodes touching the requested
    interval's left or right edge are marked censored at that edge.

    Each component result contains ``episodes`` (a chronological list),
    ``longest`` (the longest episode, with earliest start winning ties), and
    ``known_high_duration``. Episode boundaries and durations use the caller's
    integer time unit. Components without any samples have no report entry.
    """
    selected = tuple(resources)
    if (not selected or any(resource not in _RESOURCES for resource in selected)
            or len(set(selected)) != len(selected)):
        raise ValueError("resources must be a nonempty unique resource combination")

    # Materialize once so validation and the sweep see exactly the same input.
    rows = list(samples)
    joint = compute_joint_pressure_exposure(rows, start, end, ratios, max_sample_age)

    # The joint function owns the shared input validation. Keep these local
    # values for the chronological sweep after that validation has succeeded.
    start = _integer(start, "start")
    end = _integer(end, "end")
    max_sample_age = _integer(max_sample_age, "maximum sample age", minimum=1)
    if not isinstance(ratios, Mapping) or set(ratios) != set(_RESOURCES):
        raise ValueError("ratios must define cpu, memory and disk")
    if any(not _valid_ratio(ratios[name]) for name in _RESOURCES):
        raise ValueError("invalid ratio")

    histories: dict[tuple[str, str], list[tuple[int, int, int, object]]] = defaultdict(list)
    components: set[str] = set()
    for row in rows:
        resource = row["resource"]
        component = row["component"]
        histories[(resource, component)].append(
            (row["timestamp"], row["used"], row["available"], row["process_id"])
        )
        components.add(component)
    for observations in histories.values():
        observations.sort(key=lambda item: item[0])

    boundaries = {start, end}
    reset_boundaries: dict[str, set[int]] = defaultdict(set)
    for resource in selected:
        for component in components:
            observations = histories.get((resource, component), ())
            previous_process = None
            has_previous = False
            for timestamp, _used, _available, process_id in observations:
                if start < timestamp < end:
                    boundaries.add(timestamp)
                if has_previous and process_id != previous_process:
                    if start < timestamp < end:
                        reset_boundaries[component].add(timestamp)
                previous_process = process_id
                has_previous = True
                expiry = timestamp + max_sample_age
                if start < expiry < end:
                    boundaries.add(expiry)

    points = sorted(boundaries)
    episodes_by_component: dict[str, list[dict[str, object]]] = {}
    for component in sorted(components):
        rows_by_resource = {resource: histories.get((resource, component), []) for resource in selected}
        times_by_resource = {resource: [item[0] for item in values]
                             for resource, values in rows_by_resource.items()}
        episodes: list[dict[str, object]] = []
        active_start: int | None = None
        for left, right in zip(points, points[1:]):
            if left in reset_boundaries.get(component, ()) and active_start is not None:
                episodes.append({
                    "start": active_start,
                    "end": left,
                    "duration": left - active_start,
                    "left_censored": active_start == start,
                    "right_censored": False,
                })
                active_start = None
            known_high = True
            for resource in selected:
                observations = rows_by_resource[resource]
                index = bisect_right(times_by_resource[resource], left) - 1
                if index < 0:
                    known_high = False
                    break
                timestamp, used, available, _process_id = observations[index]
                numerator, denominator = ratios[resource]
                if (left >= timestamp + max_sample_age
                        or used * denominator - available * numerator <= 0):
                    known_high = False
                    break
            if known_high:
                if active_start is None:
                    active_start = left
            elif active_start is not None:
                episodes.append({
                    "start": active_start,
                    "end": left,
                    "duration": left - active_start,
                    "left_censored": active_start == start,
                    "right_censored": False,
                })
                active_start = None
        if active_start is not None:
            episodes.append({
                "start": active_start,
                "end": end,
                "duration": end - active_start,
                "left_censored": active_start == start,
                "right_censored": True,
            })
        if episodes:
            episodes_by_component[component] = episodes

    result: dict[str, dict[str, object]] = {}
    for component in sorted(components):
        episodes = episodes_by_component.get(component, [])
        high_duration = sum(int(episode["duration"]) for episode in episodes)
        aggregate_duration = sum(
            ticks for (name, above, _at, _unknown), ticks in joint.items()
            if name == component and all(resource in above for resource in selected)
        )
        assert high_duration == aggregate_duration
        longest = max(episodes, key=lambda episode: int(episode["duration"]), default=None)
        result[component] = {
            "episodes": episodes,
            "longest": longest,
            "known_high_duration": high_duration,
        }
    return result
