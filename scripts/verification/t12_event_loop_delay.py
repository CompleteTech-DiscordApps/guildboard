"""Evaluate bounded synthetic Node event-loop delay p99 observations.

Input delays may be exact samples or cumulative histogram buckets. The
evaluator separates generator scheduling lag, checks declared sampling
coverage, and only compares a percentile when the observation supports it.
It makes no host-capacity or platform claim.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from decimal import Decimal, InvalidOperation
from typing import Any


THRESHOLD_MS = Decimal("50")
MIN_STEADY_MS = 900_000
MAX_OBSERVATIONS = 100_000
UNIT_TO_MS = {"ms": Decimal("1"), "us": Decimal("0.001"), "ns": Decimal("0.000001")}
LIMITATION = (
    "Synthetic observations only; this does not establish VPS capacity or "
    "real Discord, server, device, or deployment behavior."
)


def _decimal(value: Any, label: str) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
        raise ValueError(f"{label} must be a finite nonnegative number")
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValueError(f"{label} must be a finite nonnegative number") from None
    if not result.is_finite() or result < 0:
        raise ValueError(f"{label} must be a finite nonnegative number")
    return result


def _positive_int(value: Any, label: str, *, zero: bool = False) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < (0 if zero else 1):
        bound = "nonnegative" if zero else "positive"
        raise ValueError(f"{label} must be a {bound} integer")
    return value


def _format(value: Decimal) -> str:
    if value.is_zero():
        return "0"
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text


def _convert(value: Decimal, factor: Decimal) -> Decimal:
    """Multiply finite decimals exactly, without the active context precision."""
    value_sign, value_digits, value_exponent = value.as_tuple()
    factor_sign, factor_digits, factor_exponent = factor.as_tuple()
    value_coefficient = int("".join(map(str, value_digits)) or "0")
    factor_coefficient = int("".join(map(str, factor_digits)) or "0")
    coefficient = value_coefficient * factor_coefficient
    sign = value_sign ^ factor_sign
    digits = tuple(map(int, str(coefficient)))
    return Decimal((sign, digits, value_exponent + factor_exponent))


def _rank(values: Sequence[Decimal], percentile: int) -> Decimal | None:
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(percentile * len(ordered) / 100)
    return ordered[rank - 1]


def _common(run: Mapping[str, Any]) -> tuple[str, str, Decimal, list[str], dict[str, Any]]:
    run_id = run.get("run_id")
    process_id = run.get("process_id")
    if not isinstance(run_id, str) or not run_id.strip() or len(run_id) > 128:
        raise ValueError("run_id must be a nonempty string of at most 128 characters")
    if not isinstance(process_id, str) or not process_id.strip() or len(process_id) > 128:
        raise ValueError("process_id must be a nonempty string of at most 128 characters")

    unit = run.get("unit")
    if not isinstance(unit, str) or unit not in UNIT_TO_MS:
        raise ValueError("unit must be one of ms, us, or ns")
    factor = UNIT_TO_MS[unit]
    warmup = _positive_int(run.get("warmup_ms"), "warmup_ms", zero=True)
    steady = _positive_int(run.get("steady_ms"), "steady_ms")
    drain = _positive_int(run.get("drain_ms"), "drain_ms", zero=True)
    counts = {
        "warmup": _positive_int(run.get("warmup_sample_count"), "warmup_sample_count", zero=True),
        "steady": _positive_int(run.get("steady_sample_count"), "steady_sample_count", zero=True),
        "drain": _positive_int(run.get("drain_sample_count"), "drain_sample_count", zero=True),
    }
    if max(counts.values()) > MAX_OBSERVATIONS:
        raise ValueError(f"sample counts cannot exceed {MAX_OBSERVATIONS}")
    if steady < MIN_STEADY_MS:
        return run_id, process_id, factor, [f"steady interval is shorter than {MIN_STEADY_MS} ms"], {
            "warmup_ms": warmup, "steady_ms": steady, "drain_ms": drain, "counts": counts
        }
    return run_id, process_id, factor, [], {
        "warmup_ms": warmup, "steady_ms": steady, "drain_ms": drain, "counts": counts
    }


def _coverage(run: Mapping[str, Any], steady_ms: int, observed: int) -> tuple[dict[str, Any], list[str]]:
    interval = run.get("sample_interval_ms")
    if interval is None:
        return {"expected_samples": None, "observed_samples": observed, "fraction": None}, [
            "sample interval is missing"
        ]
    interval = _positive_int(interval, "sample_interval_ms")
    expected = (steady_ms + interval - 1) // interval
    fraction = Decimal(observed) / Decimal(expected) if expected else Decimal(0)
    issues = []
    if observed != expected:
        issues.append("steady sampling coverage is incomplete")
    return {
        "expected_samples": expected,
        "observed_samples": observed,
        "fraction": _format(fraction.quantize(Decimal("0.0000000001"))),
    }, issues


def _process_check(rows: Sequence[Any], process_id: str) -> None:
    for index, row in enumerate(rows):
        if not isinstance(row, Mapping):
            raise ValueError(f"server delay sample {index} must be an object")
        observed_process = row.get("process_id", process_id)
        if observed_process != process_id:
            raise ValueError("mixed server processes in one run")


def evaluate_run(run: Mapping[str, Any]) -> dict[str, Any]:
    """Evaluate one run's server event-loop p99 against the 50 ms candidate.

    Required duration fields describe separate warmup, steady, and drain
    phases. ``sample_interval_ms`` and the steady count establish sampling
    coverage. Supply either ``server_delay_samples`` (objects with ``value``)
    or cumulative ``server_delay_buckets`` (objects with ``upper`` and
    ``count``). Scheduling lag has its own explicit unit and distribution.
    """
    if not isinstance(run, Mapping):
        raise ValueError("run must be an object")
    run_id, process_id, factor, limits, phase = _common(run)
    counts = phase["counts"]
    exact = run.get("server_delay_samples")
    buckets = run.get("server_delay_buckets")
    if (exact is None) == (buckets is None):
        raise ValueError("supply exactly one of server_delay_samples or server_delay_buckets")

    low = high = None
    if exact is not None:
        if not isinstance(exact, list) or len(exact) > MAX_OBSERVATIONS:
            raise ValueError(f"server_delay_samples must be a list of at most {MAX_OBSERVATIONS} items")
        _process_check(exact, process_id)
        values = [_convert(_decimal(row.get("value"), f"server_delay_samples[{i}].value"), factor)
                  for i, row in enumerate(exact)]
        if len(values) != counts["steady"]:
            raise ValueError("steady_sample_count must equal the number of server delay samples")
        low = high = _rank(values, 99)
        observed = len(values)
    else:
        if not isinstance(buckets, list) or not buckets or len(buckets) > MAX_OBSERVATIONS:
            raise ValueError("server_delay_buckets must be a nonempty bounded list")
        _process_check(buckets, process_id)
        previous_upper = Decimal(0)
        previous_count = 0
        rank = math.ceil(99 * counts["steady"] / 100) if counts["steady"] else 0
        for index, bucket in enumerate(buckets):
            upper = _convert(_decimal(bucket.get("upper"), f"server_delay_buckets[{index}].upper"), factor)
            count = _positive_int(bucket.get("count"), f"server_delay_buckets[{index}].count", zero=True)
            if upper <= previous_upper:
                raise ValueError("bucket upper bounds must be strictly increasing")
            if count < previous_count:
                raise ValueError("bucket counts must be monotonic")
            if low is None and rank and count >= rank:
                low, high = previous_upper, upper
            previous_upper, previous_count = upper, count
        if previous_count != counts["steady"]:
            raise ValueError("final bucket count must equal steady_sample_count")
        observed = previous_count

    coverage, coverage_limits = _coverage(run, phase["steady_ms"], observed)
    limits.extend(coverage_limits)
    result = "inconclusive"
    if low is not None and high is not None and not coverage_limits and phase["steady_ms"] >= MIN_STEADY_MS:
        if high <= THRESHOLD_MS:
            result = "pass"
        elif low > THRESHOLD_MS or (buckets is not None and low == THRESHOLD_MS):
            result = "fail"
        else:
            limits.append("p99 bucket interval straddles the 50 ms threshold")

    lag_values = run.get("generator_scheduling_lag_samples", [])
    if not isinstance(lag_values, list) or len(lag_values) > MAX_OBSERVATIONS:
        raise ValueError(f"generator_scheduling_lag_samples must be a list of at most {MAX_OBSERVATIONS} items")
    lag_unit = run.get("generator_scheduling_lag_unit")
    if lag_values and (not isinstance(lag_unit, str) or lag_unit not in UNIT_TO_MS):
        raise ValueError("generator_scheduling_lag_unit must explicitly be ms, us, or ns")
    lag_factor = UNIT_TO_MS.get(lag_unit, Decimal(1))
    lag = [_convert(_decimal(value, f"generator_scheduling_lag_samples[{index}]"), lag_factor)
           for index, value in enumerate(lag_values)]

    output: dict[str, Any] = {
        "run_id": run_id,
        "process_id": process_id,
        "result": result,
        "threshold_ms": "50",
        "sample_count": observed,
        "coverage": coverage,
        "phase_sample_counts": counts,
        "generator_scheduling_lag_ms": {
            "sample_count": len(lag),
            "p99_ms": None if _rank(lag, 99) is None else _format(_rank(lag, 99)),
        },
        "limitations": [LIMITATION, *limits],
    }
    if low is not None and high is not None:
        output["p99_interval_ms"] = [_format(low), _format(high)]
        if low == high:
            output["p99_ms"] = _format(low)
    else:
        output["p99_interval_ms"] = None
        output["p99_ms"] = None
    return output
