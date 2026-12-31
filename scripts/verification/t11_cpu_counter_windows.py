"""Build comparable CPU utilization intervals from synthetic counter samples."""

from dataclasses import dataclass
import math
from typing import Iterable


@dataclass(frozen=True)
class CpuSample:
    """One cumulative process CPU reading at a monotonic instant.

    ``coverage_complete`` describes the interval ending at this sample. Set
    ``allocation_boundary`` when the allocation change occurred exactly at
    this sample, so the preceding interval still uses the previous allocation.
    ``process_id`` must distinguish process starts, including PID reuse.
    """

    monotonic_seconds: float
    process_cpu_seconds: float
    available_cpus: float
    process_id: str
    coverage_complete: bool = True
    allocation_boundary: bool = False


@dataclass(frozen=True)
class CpuInterval:
    start_monotonic_seconds: float
    end_monotonic_seconds: float
    elapsed_seconds: float | None
    process_cpu_seconds: float | None
    available_cpus: float | None
    cpu_cores_used: float | None
    utilization_percent: float | None
    flags: tuple[str, ...]

    @property
    def eligible(self) -> bool:
        return not self.flags and self.utilization_percent is not None

    @property
    def available_cpu_seconds(self) -> float | None:
        if self.elapsed_seconds is None or self.available_cpus is None:
            return None
        return self.elapsed_seconds * self.available_cpus


@dataclass(frozen=True)
class CpuWindow:
    process_cpu_seconds: float
    elapsed_seconds: float
    available_cpu_seconds: float
    cpu_cores_used: float | None
    utilization_percent: float | None
    complete: bool
    flags: tuple[str, ...]


def _finite_number(value: object, field: str, *, positive: bool = False) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field} must be a finite number")
    result = float(value)
    if not math.isfinite(result) or result < 0 or (positive and result <= 0):
        raise ValueError(f"{field} must be a finite {'positive' if positive else 'nonnegative'} number")
    return result


def _validate_sample(sample: CpuSample) -> None:
    if not isinstance(sample, CpuSample):
        raise ValueError("samples must be CpuSample values")
    _finite_number(sample.monotonic_seconds, "monotonic_seconds")
    _finite_number(sample.process_cpu_seconds, "process_cpu_seconds")
    _finite_number(sample.available_cpus, "available_cpus", positive=True)
    if not isinstance(sample.process_id, str) or not sample.process_id:
        raise ValueError("process_id must be a nonempty string")
    if type(sample.coverage_complete) is not bool or type(sample.allocation_boundary) is not bool:
        raise ValueError("coverage and boundary markers must be booleans")


def build_intervals(samples: Iterable[CpuSample]) -> tuple[CpuInterval, ...]:
    """Convert ordered cumulative samples into intervals without guessing gaps.

    A counter is only differenced within one process identity. An allocation
    change is attributable to the prior allocation only when the later sample
    explicitly marks an exact boundary. Coverage is supplied by the caller;
    no sampling-gap threshold is inferred.
    """

    ordered = tuple(samples)
    for sample in ordered:
        _validate_sample(sample)

    result: list[CpuInterval] = []
    for previous, current in zip(ordered, ordered[1:]):
        elapsed = current.monotonic_seconds - previous.monotonic_seconds
        flags: list[str] = []
        if elapsed <= 0:
            flags.append("invalid_elapsed_time")
            elapsed_value = None
        else:
            elapsed_value = elapsed

        cpu_delta: float | None = None
        cores: float | None = None
        utilization: float | None = None
        allocation = previous.available_cpus

        if previous.process_id != current.process_id:
            flags.append("process_restart")
        else:
            cpu_delta = current.process_cpu_seconds - previous.process_cpu_seconds
            if cpu_delta < 0:
                flags.append("counter_regression")
            elif elapsed_value is not None:
                cores = cpu_delta / elapsed_value
                utilization = cores / allocation * 100

        if current.available_cpus != previous.available_cpus and not current.allocation_boundary:
            flags.append("allocation_change_without_boundary")
        if not current.coverage_complete:
            flags.append("missing_coverage")
        if flags:
            utilization = None

        result.append(CpuInterval(
            start_monotonic_seconds=previous.monotonic_seconds,
            end_monotonic_seconds=current.monotonic_seconds,
            elapsed_seconds=elapsed_value,
            process_cpu_seconds=cpu_delta,
            available_cpus=allocation,
            cpu_cores_used=cores,
            utilization_percent=utilization,
            flags=tuple(flags),
        ))
    return tuple(result)


def combine_window(intervals: Iterable[CpuInterval]) -> CpuWindow:
    """Combine intervals with weighted totals and preserve incomplete status."""

    items = tuple(intervals)
    if not items:
        raise ValueError("at least one interval is required")

    cpu_total = 0.0
    elapsed_total = 0.0
    allocation_total = 0.0
    flags: list[str] = []
    complete = True
    for interval in items:
        if interval.process_cpu_seconds is None:
            complete = False
            flags.extend(interval.flags or ("missing_interval_reading",))
            continue
        cpu_total += interval.process_cpu_seconds

        if interval.elapsed_seconds is None:
            complete = False
            flags.extend(interval.flags or ("missing_interval_reading",))
            continue
        elapsed_total += interval.elapsed_seconds
        available = interval.available_cpu_seconds
        if available is None:
            complete = False
            flags.extend(interval.flags or ("missing_allocation",))
            continue
        allocation_total += available
        if not interval.eligible:
            complete = False
            flags.extend(interval.flags)

    cores = cpu_total / elapsed_total if elapsed_total > 0 else None
    utilization = cpu_total / allocation_total * 100 if complete and allocation_total > 0 else None
    return CpuWindow(
        process_cpu_seconds=cpu_total,
        elapsed_seconds=elapsed_total,
        available_cpu_seconds=allocation_total,
        cpu_cores_used=cores,
        utilization_percent=utilization,
        complete=complete,
        flags=tuple(dict.fromkeys(flags)),
    )
