"""Pair independently sampled usage and capacity observations without inference."""

from collections import defaultdict
from collections.abc import Mapping
from bisect import bisect_left, bisect_right
from math import gcd


MAX_SAMPLES = 20_000
_FIELDS = frozenset({
    "kind", "component", "process_generation", "resource", "unit", "timestamp", "value",
})


def _nonnegative_integer(value):
    return type(value) is int and value >= 0


def _identity(value):
    return type(value) is str and 0 < len(value) <= 128 and bool(value.strip())


def _validate_sample(sample):
    if not isinstance(sample, Mapping) or set(sample) != _FIELDS:
        raise ValueError("invalid capacity observation")
    kind = sample["kind"]
    component = sample["component"]
    generation = sample["process_generation"]
    resource = sample["resource"]
    unit = sample["unit"]
    timestamp = sample["timestamp"]
    value = sample["value"]
    if kind not in ("usage", "capacity"):
        raise ValueError("invalid capacity observation")
    if (not _identity(component) or not _identity(resource) or not _identity(unit)
            or not ((type(generation) is str and _identity(generation))
                    or _nonnegative_integer(generation))
            or not _nonnegative_integer(timestamp) or not _nonnegative_integer(value)):
        raise ValueError("invalid capacity observation")
    return kind, (component, generation, resource, unit), timestamp, value


def pair_capacity_samples(samples, max_sample_age):
    """Pair each usage with its latest preceding capacity in the same identity.

    Records are mappings with exactly ``kind``, ``component``,
    ``process_generation``, ``resource``, ``unit``, ``timestamp`` and ``value``.
    Timestamps and ``max_sample_age`` use the caller's same nonnegative integer
    time unit. The age boundary is inclusive. A process generation is part of
    the key, so observations from before a reset can never supply a denominator.

    Return successful pairs and separate unmatched, ambiguous and expired
    usage records. A zero capacity is unmatched because its usage ratio is
    undefined. Ratios are reduced integer numerator/denominator values; no
    floating point conversion or over-capacity clipping is performed.
    Result indices refer to positions in the original input sequence.
    """
    if type(max_sample_age) is not int or max_sample_age < 0:
        raise ValueError("invalid maximum sample age")
    if type(samples) not in (list, tuple) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid capacity observations")

    capacities = defaultdict(list)
    usages = []
    for index, sample in enumerate(samples):
        kind, key, timestamp, value = _validate_sample(sample)
        if kind == "capacity":
            capacities[key].append((timestamp, index, value))
        else:
            usages.append((index, key, timestamp, value))

    for observations in capacities.values():
        observations.sort(key=lambda row: (row[0], row[1]))

    pairs = []
    unmatched = []
    ambiguous = []
    expired = []
    for usage_index, key, timestamp, usage in usages:
        observations = capacities.get(key, ())
        latest_end = bisect_right(observations, timestamp, key=lambda row: row[0])
        if latest_end == 0:
            unmatched.append({"usage_index": usage_index, "reason": "no_preceding_capacity"})
            continue

        latest_timestamp = observations[latest_end - 1][0]
        latest_start = bisect_left(observations, latest_timestamp, 0, latest_end,
                                   key=lambda row: row[0])
        latest = observations[latest_start:latest_end]
        distinct_values = {row[2] for row in latest}
        if len(distinct_values) > 1:
            ambiguous.append({
                "usage_index": usage_index,
                "capacity_timestamp": latest_timestamp,
                "capacity_indices": sorted(row[1] for row in latest),
            })
            continue

        capacity_timestamp, capacity_index, capacity = latest[0]
        age = timestamp - capacity_timestamp
        if age > max_sample_age:
            expired.append({
                "usage_index": usage_index,
                "capacity_index": capacity_index,
                "age": age,
                "max_age": max_sample_age,
            })
            continue
        if capacity == 0:
            unmatched.append({
                "usage_index": usage_index,
                "reason": "zero_capacity",
                "capacity_index": capacity_index,
            })
            continue

        divisor = gcd(usage, capacity)
        # gcd(0, positive) is positive, preserving an exact 0/1 ratio.
        pairs.append({
            "usage_index": usage_index,
            "capacity_index": capacity_index,
            "skew": age,
            "usage": usage,
            "capacity": capacity,
            "ratio_numerator": usage // divisor,
            "ratio_denominator": capacity // divisor,
        })

    return {"pairs": pairs, "unmatched": unmatched, "ambiguous": ambiguous, "expired": expired}
