"""Diagnose synthetic generator calibrations against one shared reference.

Consistency means the supplied observations admit a history within the bounds.
It cannot establish actual drift between observations or certify synchronized
clocks. This fixture reads no clocks and makes no latency corrections.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from fractions import Fraction
from itertools import pairwise


Range = tuple[int, int]
Reading = tuple[int, tuple[int | None, int | None] | None]
PPM = 1_000_000
MAX_SAMPLES = 100_000


@dataclass(frozen=True)
class Interval:
    """Entry i describes observations i and i+1 in acquisition order."""

    status: str
    minimum_drift_ns: int | None = None
    minimum_drift_ppm: Fraction | None = None


@dataclass(frozen=True)
class GeneratorReport:
    offsets_ns: tuple[Range | None, ...]
    intervals: tuple[Interval, ...]
    limitations: tuple[str, ...]

    @property
    def full_run_consistent(self) -> bool:
        return not self.limitations


@dataclass(frozen=True)
class RunReport:
    generators: dict[str, GeneratorReport]

    @property
    def full_run_consistent(self) -> bool:
        return all(row.full_run_consistent for row in self.generators.values())


@dataclass(frozen=True)
class _Sample:
    local: int
    offset: Range | None
    problem: str | None


def _integer(value: int, field: str) -> int:
    if type(value) is not int or value < 0 or value.bit_length() > 128:
        raise ValueError(f"invalid {field}")
    return value


def _pair(value: object, field: str) -> None:
    if not isinstance(value, (tuple, list)) or len(value) != 2:
        raise ValueError(f"invalid {field}")


def _sample(reading: Reading, max_uncertainty_ns: int) -> _Sample:
    _pair(reading, "reading")
    local, bracket = reading
    _integer(local, "local_ns")
    if bracket is None:
        return _Sample(local, None, "missing_calibration")
    _pair(bracket, "reference bracket")
    before, after = bracket
    for endpoint in bracket:
        if endpoint is not None:
            _integer(endpoint, "reference_ns")
    if before is None or after is None:
        return _Sample(local, None, "missing_calibration")
    if before > after:
        return _Sample(local, None, "crossed_clocks")
    problem = "excessive_uncertainty" if after - before > max_uncertainty_ns else None
    return _Sample(local, (before - local, after - local), problem)


def _evaluate(samples: list[_Sample], run_ns: Range, max_gap_ns: int,
              max_drift_ppm: int) -> GeneratorReport:
    intervals = []
    limitations = {s.problem for s in samples if s.problem}
    reachable = None
    for left, right in pairwise(samples):
        elapsed = right.local - left.local
        problem = left.problem or right.problem
        if elapsed <= 0:
            problem = "reset"
        elif (left.offset is not None and right.offset is not None
              and left.local + left.offset[1] > right.local + right.offset[0]):
            problem = "crossed_clocks"
        elif elapsed > max_gap_ns and not problem:
            problem = "unobserved_gap"
        if problem or left.offset is None or right.offset is None:
            intervals.append(Interval(problem or "missing_calibration"))
            reachable = None
            continue

        low, high = left.offset
        next_low, next_high = right.offset
        distance = max(0, next_low - high, low - next_high)
        rate = Fraction(distance * PPM, elapsed)

        # Adjacent pairs can require incompatible choices at their shared
        # sample. Carry all reachable offsets in millionths of a nanosecond
        # so fractional budgets survive consecutive intersections exactly.
        prior_low, prior_high = reachable or (low * PPM, high * PPM)
        budget = elapsed * max_drift_ppm
        lower = max(next_low * PPM, prior_low - budget)
        upper = min(next_high * PPM, prior_high + budget)
        if lower <= upper:
            status = "consistent"
            reachable = (lower, upper)
        else:
            status = "excessive_drift" if rate > max_drift_ppm else "inconsistent_history"
            reachable = None
        intervals.append(Interval(status, distance, rate))

    limitations.update(i.status for i in intervals if i.status != "consistent")
    if not intervals:
        limitations.add("missing_calibration")
    else:
        # Require coverage even at the latest possible first observation
        # and the earliest possible last observation.
        first, last = samples[0], samples[-1]
        if first.offset is not None and first.local + first.offset[1] > run_ns[0]:
            limitations.add("unobserved_start")
        if last.offset is not None and last.local + last.offset[0] < run_ns[1]:
            limitations.add("unobserved_end")
    return GeneratorReport(tuple(s.offset for s in samples), tuple(intervals),
                           tuple(sorted(limitations)))


def assess_clock_drift(
    traces: Mapping[str, Sequence[Reading]], *, run_ns: Range,
    max_uncertainty_ns: int, max_gap_ns: int, max_drift_ppm: int,
) -> RunReport:
    """Assess ordered (local_ns, (reference_before_ns, reference_after_ns)) pairs.

    Supply one trace per expected generator, including empty traces. Use None
    for a missing bracket or endpoint. Each reference bracket encloses its
    local reading and must precede the next bracket. Offsets are reference
    minus local, with closed bounds. Uncertainty is the full bracket width.
    The gap limit applies to elapsed local time. Drift is the minimum absolute
    offset change divided by that elapsed time, in parts per million. All
    limits are inclusive. Equal or decreasing local readings start a new epoch.

    The full trace must be consistent and bracket the positive-duration
    reference window run_ns. No evidence is inferred beyond a trace or across
    a break. Inputs are unsigned integers of at most 128 bits.
    """
    _pair(run_ns, "run_ns")
    start, end = run_ns
    if _integer(start, "run_ns") >= _integer(end, "run_ns"):
        raise ValueError("invalid run_ns")
    _integer(max_uncertainty_ns, "max_uncertainty_ns")
    _integer(max_drift_ppm, "max_drift_ppm")
    if not _integer(max_gap_ns, "max_gap_ns"):
        raise ValueError("invalid max_gap_ns")
    if not isinstance(traces, Mapping) or not traces or len(traces) > MAX_SAMPLES:
        raise ValueError("invalid traces")

    reports = {}
    count = 0
    for name, trace in traces.items():
        if not isinstance(name, str) or len(name) > 96 or not name.strip():
            raise ValueError("invalid generator")
        if not isinstance(trace, (list, tuple)):
            raise ValueError("invalid trace")
        count += len(trace)
        if count > MAX_SAMPLES:
            raise ValueError("too many samples")
        samples = [_sample(reading, max_uncertainty_ns) for reading in trace]
        reports[name] = _evaluate(samples, run_ns, max_gap_ns, max_drift_ppm)
    return RunReport(reports)
