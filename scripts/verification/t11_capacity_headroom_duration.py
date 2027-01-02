"""Offline synthetic headroom-duration arithmetic for GB-T11.02.02.T1.

The caller supplies capacity, current demand, and an explicit incremental
workload in matching units. Results describe only those synthetic inputs;
they do not forecast production capacity or set operational thresholds.
"""

from dataclasses import dataclass
from fractions import Fraction


MAX_SAMPLES = 10_000
MAX_RESOURCES = 128
MAX_SAFE_INTEGER = 2**53 - 1


@dataclass(frozen=True, slots=True)
class ResourceReading:
    """A synchronized demand and capacity reading for one resource."""

    unit: str
    used: int
    capacity: int


@dataclass(frozen=True, slots=True)
class CapacitySample:
    """A timestamped snapshot that applies for at most ``cadence_ms``."""

    timestamp_ms: int
    resources: dict[str, ResourceReading]
    complete: bool = True


@dataclass(frozen=True, slots=True)
class IncrementalDemand:
    """Explicit additional amount requested for a resource, in its unit."""

    unit: str
    amount: int


def _safe_integer(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _valid_name(value):
    return type(value) is str and 1 <= len(value) <= 128 and bool(value.strip())


def analyze_headroom_duration(
    samples: list[CapacitySample] | tuple[CapacitySample, ...],
    incremental: dict[str, IncrementalDemand],
    *,
    start_ms: int,
    end_ms: int,
    cadence_ms: int,
) -> dict:
    """Measure synthetic feasible and unknown time on ``[start_ms, end_ms)``.

    Each sample applies from its timestamp until the next timestamp or its
    cadence deadline, whichever comes first. Gaps, incomplete samples and
    missing required resources are unknown and break feasible continuity.
    The horizon clips the last sample, so a partial final interval is counted
    for its actual duration.
    """
    if type(samples) not in (list, tuple) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid capacity sample batch")
    if (not _safe_integer(start_ms) or not _safe_integer(end_ms) or end_ms <= start_ms
            or not _safe_integer(cadence_ms) or cadence_ms == 0):
        raise ValueError("invalid requested interval")
    if type(incremental) is not dict or not 1 <= len(incremental) <= MAX_RESOURCES:
        raise ValueError("invalid incremental demand")

    for name, addition in incremental.items():
        if (not _valid_name(name) or type(addition) is not IncrementalDemand
                or not _valid_name(addition.unit) or not _safe_integer(addition.amount)):
            raise ValueError("invalid incremental demand")

    previous_timestamp = None
    for sample in samples:
        if (type(sample) is not CapacitySample or not _safe_integer(sample.timestamp_ms)
                or not start_ms <= sample.timestamp_ms < end_ms
                or type(sample.complete) is not bool):
            raise ValueError("invalid capacity sample")
        if previous_timestamp is not None and sample.timestamp_ms <= previous_timestamp:
            raise ValueError("sample timestamps must increase")
        if type(sample.resources) is not dict or len(sample.resources) > MAX_RESOURCES:
            raise ValueError("invalid resource readings")
        for name, reading in sample.resources.items():
            if (not _valid_name(name) or name not in incremental
                    or type(reading) is not ResourceReading
                    or not _valid_name(reading.unit)
                    or not _safe_integer(reading.used)
                    or not _safe_integer(reading.capacity)):
                raise ValueError("invalid resource reading")
            if reading.unit != incremental[name].unit:
                raise ValueError("incompatible resource units")
        previous_timestamp = sample.timestamp_ms

    intervals = []
    feasible_ms = unknown_ms = infeasible_ms = 0
    longest_ms = current_ms = 0
    cursor = start_ms

    def add_unknown(left, right, missing=()):
        nonlocal unknown_ms, current_ms
        if right <= left:
            return
        intervals.append({
            "start_ms": left,
            "end_ms": right,
            "status": "unknown",
            "missing_resources": sorted(missing),
        })
        unknown_ms += right - left
        current_ms = 0

    for index, sample in enumerate(samples):
        if sample.timestamp_ms > cursor:
            add_unknown(cursor, sample.timestamp_ms)

        next_timestamp = (samples[index + 1].timestamp_ms
                          if index + 1 < len(samples) else end_ms)
        stop = min(sample.timestamp_ms + cadence_ms, next_timestamp, end_ms)
        if stop <= sample.timestamp_ms:
            continue
        required = set(incremental)
        missing = required - sample.resources.keys()
        if not sample.complete or missing:
            add_unknown(sample.timestamp_ms, stop, missing)
        else:
            slack = {
                name: sample.resources[name].capacity - sample.resources[name].used
                       - addition.amount
                for name, addition in incremental.items()
            }
            feasible = all(value >= 0 for value in slack.values())
            if feasible:
                # Compare remaining capacity as an exact fraction of total
                # capacity. A zero-capacity exact fit has normalized slack 0.
                normalized_slack = {
                    name: (Fraction(value, sample.resources[name].capacity)
                           if sample.resources[name].capacity else Fraction(0))
                    for name, value in slack.items()
                }
                minimum_slack = min(normalized_slack.values())
                limiting = sorted(name for name, value in normalized_slack.items()
                                  if value == minimum_slack)
            else:
                # Raw slack has unrelated units; report every resource that
                # makes the requested workload infeasible instead of ranking.
                limiting = sorted(name for name, value in slack.items() if value < 0)
            duration = stop - sample.timestamp_ms
            intervals.append({
                "start_ms": sample.timestamp_ms,
                "end_ms": stop,
                "status": "feasible" if feasible else "infeasible",
                "slack": slack,
                "limiting_resources": limiting,
            })
            if feasible:
                feasible_ms += duration
                current_ms += duration
                longest_ms = max(longest_ms, current_ms)
            else:
                infeasible_ms += duration
                current_ms = 0
        cursor = stop

    if cursor < end_ms:
        add_unknown(cursor, end_ms)

    return {
        "intervals": intervals,
        "feasible_ms": feasible_ms,
        "infeasible_ms": infeasible_ms,
        "unknown_ms": unknown_ms,
        "longest_contiguous_feasible_ms": longest_ms,
    }
