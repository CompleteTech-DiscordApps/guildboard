"""Offline adjacent disk I/O counter windows for synthetic device samples.

This reports arithmetic over caller-supplied cumulative counters. It does not
read host devices, estimate capacity, or apply alert thresholds.
"""

from dataclasses import dataclass, field


MAX_SAMPLES = 10_000
MAX_LABEL_LENGTH = 128
NANOSECONDS_PER_SECOND = 1_000_000_000


@dataclass(frozen=True, slots=True)
class DeviceIOSample:
    """Cumulative byte and completed-request counters at one synthetic instant.

    ``device`` names a bounded logical series; ``generation`` changes when a
    device is replaced, and ``run_id`` changes when its counters restart.
    Counter fields may be ``None`` to record missing evidence.
    """

    device: str = field(repr=False)
    generation: str = field(repr=False)
    run_id: str = field(repr=False)
    timestamp_ns: int
    read_bytes: int | None
    written_bytes: int | None
    read_completed: int | None
    write_completed: int | None


def _integer(value, field_name):
    if type(value) is not int or value < 0:
        raise ValueError(f"{field_name} must be a nonnegative integer")
    return value


def _label(value, field_name):
    if (type(value) is not str or not value or len(value) > MAX_LABEL_LENGTH
            or not value.strip()):
        raise ValueError(f"{field_name} must be a bounded nonempty label")
    return value


def _ratio(numerator, denominator):
    """Return an exact, unit-bearing ratio, or None when its denominator is zero."""
    if denominator == 0:
        return None
    return {"numerator": numerator, "denominator": denominator}


def _validate(sample):
    if type(sample) is not DeviceIOSample:
        raise ValueError("invalid device I/O sample")
    device = _label(sample.device, "device")
    generation = _label(sample.generation, "generation")
    run_id = _label(sample.run_id, "run_id")
    timestamp = _integer(sample.timestamp_ns, "timestamp_ns")
    counters = (sample.read_bytes, sample.written_bytes,
                sample.read_completed, sample.write_completed)
    for name, value in zip(("read_bytes", "written_bytes", "read_completed", "write_completed"), counters):
        if value is not None:
            _integer(value, name)
    return device, generation, run_id, timestamp


def analyze_disk_io_windows(samples, *, max_gap_ns):
    """Compare adjacent samples independently per logical device.

    The inclusive ``max_gap_ns`` is the largest allowed observed interval.
    First observations and intervals broken by restart, replacement, a long
    gap, or missing fields are reported as boundaries and never paired across.
    A regressed counter is a reset boundary. Equal counters are an idle
    interval. Each interval retains its observed duration and exact ratio
    components, so intervals of different lengths are never averaged.

    Input order is significant. Duplicate or reversed timestamps per device
    invalidate the batch, even across a boundary. Returned indexes refer to
    the input list; labels are bounded synthetic identifiers.
    """
    max_gap_ns = _integer(max_gap_ns, "max_gap_ns")
    if type(samples) not in (list, tuple) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid device I/O sample batch")

    previous = {}
    intervals = []
    boundary_counts = {
        "baseline": 0, "restart": 0, "replacement": 0,
        "gap": 0, "missing": 0, "reset": 0,
    }
    idle_count = active_count = 0
    for index, sample in enumerate(samples):
        device, generation, run_id, timestamp = _validate(sample)
        prior_index = previous.get(device)
        previous[device] = index
        if prior_index is None:
            boundary_counts["baseline"] += 1
            continue

        before = samples[prior_index]
        _, old_generation, old_run_id, old_timestamp = _validate(before)
        if timestamp <= old_timestamp:
            raise ValueError("device timestamps must be strictly increasing")
        elapsed_ns = timestamp - old_timestamp
        if generation != old_generation:
            boundary_counts["replacement"] += 1
            continue
        if run_id != old_run_id:
            boundary_counts["restart"] += 1
            continue
        if elapsed_ns > max_gap_ns:
            boundary_counts["gap"] += 1
            continue
        values = (sample.read_bytes, sample.written_bytes,
                  sample.read_completed, sample.write_completed)
        old_values = (before.read_bytes, before.written_bytes,
                      before.read_completed, before.write_completed)
        if any(value is None for value in (*values, *old_values)):
            boundary_counts["missing"] += 1
            continue

        deltas = tuple(value - old for value, old in zip(values, old_values))
        if any(delta < 0 for delta in deltas):
            boundary_counts["reset"] += 1
            continue
        read_delta, written_delta, read_ops, write_ops = deltas
        transferred = read_delta + written_delta
        completed = read_ops + write_ops
        idle = all(delta == 0 for delta in deltas)
        intervals.append({
            "device": device,
            "from_index": prior_index,
            "to_index": index,
            "duration_ns": elapsed_ns,
            "read_bytes": read_delta,
            "written_bytes": written_delta,
            "read_completed": read_ops,
            "write_completed": write_ops,
            "read_bytes_per_second": _ratio(read_delta * NANOSECONDS_PER_SECOND, elapsed_ns),
            "written_bytes_per_second": _ratio(written_delta * NANOSECONDS_PER_SECOND, elapsed_ns),
            "bytes_per_completed_request": _ratio(transferred, completed),
            "state": "idle" if idle else "active",
        })
        if idle:
            idle_count += 1
        else:
            active_count += 1

    return {
        "intervals": intervals,
        "boundary_counts": boundary_counts,
        "idle_count": idle_count,
        "active_count": active_count,
        "units": {
            "duration": "nanoseconds",
            "read_bytes": "bytes",
            "written_bytes": "bytes",
            "read_completed": "requests",
            "write_completed": "requests",
            "throughput_ratio": "bytes_per_second",
            "mean_size_ratio": "bytes_per_completed_request",
        },
    }
