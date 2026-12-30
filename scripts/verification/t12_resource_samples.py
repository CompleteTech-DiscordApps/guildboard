"""Analyze synthetic host samples against T12 resource investigation limits.

This module consumes fixture observations only. It does not collect host metrics,
run a workload, or establish a production capacity or release claim.
"""

from math import ceil, isfinite


RESOURCE_LIMITS = {
    "cpu": {"operator": "<=", "value": 70, "unit": "percent"},
    "available_memory": {"operator": ">=", "value": 20, "unit": "percent_capacity"},
    "free_data_disk": {"operator": ">=", "value": 20, "unit": "percent_capacity"},
    "event_loop_delay_p99": {"operator": "<=", "value": 50, "unit": "ms"},
}


def _number(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value):
        raise ValueError(f"{label} must be a finite number")
    return value


def _intervals(value):
    if not isinstance(value, dict) or set(value) != {"warmup", "steady", "drain"}:
        raise ValueError("intervals must declare warmup, steady, and drain")
    parsed = {}
    for name in ("warmup", "steady", "drain"):
        interval = value[name]
        if not isinstance(interval, dict) or set(interval) != {"start_ms", "end_ms"}:
            raise ValueError(f"{name} interval must have start_ms and end_ms")
        start = interval["start_ms"]
        end = interval["end_ms"]
        if (isinstance(start, bool) or not isinstance(start, int) or
                isinstance(end, bool) or not isinstance(end, int) or start < 0 or end <= start):
            raise ValueError(f"{name} interval must have nonnegative integer bounds")
        parsed[name] = (start, end)
    if parsed["warmup"][1] > parsed["steady"][0] or parsed["steady"][1] > parsed["drain"][0]:
        raise ValueError("intervals must not overlap")
    return parsed


def _phase(at_ms, intervals):
    for name, (start, end) in intervals.items():
        if start <= at_ms < end:
            return name
    return None


def _comparison(values, limit, *, lower_is_better, missing_count, observation_count):
    violating = sum(value > limit if lower_is_better else value < limit for value in values)
    return {
        "operator": "<=" if lower_is_better else ">=",
        "threshold": limit,
        "sample_count": len(values),
        "steady_observation_count": observation_count,
        "missing_count": missing_count,
        "passing_count": len(values) - violating,
        "violating_count": violating,
        "passes": bool(values) and violating == 0,
    }


def analyze_resource_samples(workload):
    """Return per-candidate comparisons from one ordered, synthetic run record.

    The steady interval is half-open. Samples in warmup, drain, or declared gaps
    remain counted by phase but are not carried into steady measurements.
    Missing metric values are omitted from that metric's denominator and reported
    explicitly; no interpolation or forward fill is performed.
    """
    if not isinstance(workload, dict):
        raise ValueError("workload must be an object")
    run_id = workload.get("run_id")
    host_id = workload.get("host_id")
    if not isinstance(run_id, str) or not run_id or not isinstance(host_id, str) or not host_id:
        raise ValueError("run_id and host_id must be nonempty strings")
    expected_units = {"cpu": "percent", "memory": "bytes", "disk": "bytes", "event_loop_delay": "ms"}
    if workload.get("units") != expected_units:
        raise ValueError("units do not match the supported metric units")
    intervals = _intervals(workload.get("intervals"))
    samples = workload.get("samples")
    if not isinstance(samples, list):
        raise ValueError("samples must be an ordered list")

    counts = {"warmup": 0, "steady": 0, "drain": 0}
    steady = []
    previous_at = None
    for sample in samples:
        if not isinstance(sample, dict):
            raise ValueError("each sample must be an object")
        at_ms = sample.get("at_ms")
        if isinstance(at_ms, bool) or not isinstance(at_ms, int) or at_ms < 0:
            raise ValueError("sample at_ms must be a nonnegative integer")
        if previous_at is not None and at_ms < previous_at:
            raise ValueError("samples must be ordered by at_ms")
        previous_at = at_ms
        if sample.get("host_id") != host_id:
            raise ValueError("host_id does not match workload")
        if sample.get("run_id") != run_id:
            raise ValueError("run_id does not match workload")
        phase = _phase(at_ms, intervals)
        if phase is not None:
            counts[phase] += 1
            if phase == "steady":
                steady.append(sample)

    values = {"cpu": [], "available_memory": [], "free_data_disk": [], "event_loop_delay": []}
    missing = {name: 0 for name in values}
    steady_gaps = []
    steady_start, steady_end = intervals["steady"]
    times = [sample["at_ms"] for sample in steady]
    # Preserve observed gaps without filling them. The reported durations are
    # exact differences between adjacent steady timestamps.
    steady_gaps.extend(right - left for left, right in zip(times, times[1:]) if right > left)

    for sample in steady:
        for key, name in (("cpu_percent", "cpu"),
                          ("available_memory", "available_memory"),
                          ("free_data_disk", "free_data_disk"),
                          ("event_loop_delay", "event_loop_delay")):
            if key not in sample:
                missing[name] += 1
                continue
            value = _number(sample[key], key)
            if value < 0:
                raise ValueError(f"{key} must be nonnegative")
            if name == "cpu":
                if value > 100:
                    raise ValueError("cpu_percent must be at most 100")
                values[name].append(value)
            elif name == "event_loop_delay":
                values[name].append(value)
            else:
                capacity_key = "memory_capacity" if name == "available_memory" else "data_disk_capacity"
                capacity = _number(sample.get(capacity_key), capacity_key)
                if capacity <= 0:
                    raise ValueError("capacity must be positive")
                if value > capacity:
                    raise ValueError(f"{key} cannot exceed capacity")
                values[name].append(100 * value / capacity)

    comparisons = {
        "cpu": _comparison(values["cpu"], RESOURCE_LIMITS["cpu"]["value"],
                            lower_is_better=True, missing_count=missing["cpu"],
                            observation_count=len(steady)),
        "available_memory": _comparison(values["available_memory"], 20,
                                         lower_is_better=False, missing_count=missing["available_memory"],
                                         observation_count=len(steady)),
        "free_data_disk": _comparison(values["free_data_disk"], 20,
                                       lower_is_better=False, missing_count=missing["free_data_disk"],
                                       observation_count=len(steady)),
    }
    delay_values = values["event_loop_delay"]
    p99 = sorted(delay_values)[ceil(0.99 * len(delay_values)) - 1] if delay_values else None
    delay_violations = sum(delay > 50 for delay in delay_values)
    comparisons["event_loop_delay_p99"] = {
        "operator": "<=",
        "threshold": 50,
        "unit": "ms",
        "sample_count": len(delay_values),
        "steady_observation_count": len(steady),
        "missing_count": missing["event_loop_delay"],
        "nearest_rank_p99_ms": p99,
        "passing_count": len(delay_values) - delay_violations,
        "violating_count": delay_violations,
        "passes": p99 is not None and p99 <= 50,
    }
    return {
        "run_id": run_id,
        "host_id": host_id,
        "steady_interval_ms": {"start_ms": steady_start, "end_ms": steady_end},
        "phase_counts": counts,
        "steady_observation_count": len(steady),
        "steady_gaps_ms": steady_gaps,
        "comparisons": comparisons,
        "evidence_level": "synthetic_fixture",
    }
