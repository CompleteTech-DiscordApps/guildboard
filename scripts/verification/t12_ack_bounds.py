"""Bound ACK quantiles when eligible commands have censored responses.

The caller supplies attempts from one already-qualified baseline run. This
module performs no RTT qualification, measurement, I/O, or acceptance decision.
Timeouts and losses remain in the eligible-new-command denominator; their
observed wait is only a lower bound on the unknown send-to-durable-ACK time.
Conflicts, declines, and retries are counted separately and excluded.
"""

from __future__ import annotations

from collections import Counter
from math import isfinite
from typing import Any, Mapping, Sequence


MAX_ATTEMPTS = 1_000_000
QUANTILES = {"p95": 95, "p99": 99}
OUTCOMES = {"acknowledged", "timeout", "loss", "conflict", "decline", "retry"}


def _mapping(value: Any, field: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ValueError(f"invalid {field}")
    return value


def _text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"invalid {field}")
    return value


def _number(value: Any, field: str) -> int | float:
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or value < 0 or (isinstance(value, float) and not isfinite(value))):
        raise ValueError(f"invalid {field}")
    return value


def _attempts(value: Any) -> Sequence[Mapping[str, Any]]:
    if not isinstance(value, (list, tuple)) or len(value) > MAX_ATTEMPTS:
        raise ValueError("invalid attempts")
    return tuple(_mapping(row, "attempt") for row in value)


def evaluate_ack_bounds(
    baseline: Mapping[str, Any], attempts: Sequence[Mapping[str, Any]]
) -> dict[str, Any]:
    """Return nearest-rank p95/p99 bounds for a qualified baseline run.

    A lower endpoint is the nearest-rank value after sorting observed ACK
    timings and censored waiting lower bounds together. The upper endpoint is
    the same rank among observed ACK timings when that many ACKs exist; it is
    otherwise unknown. This is conservative because each censored duration
    has no known finite upper bound.
    """
    source = _mapping(baseline, "baseline")
    run_id = _text(source.get("run_id"), "run_id")
    if source.get("qualified") is not True:
        raise ValueError("baseline must already be qualified")
    thresholds = _mapping(source.get("candidate_thresholds_ms"), "candidate_thresholds_ms")
    if set(thresholds) != set(QUANTILES):
        raise ValueError("candidate_thresholds_ms must define p95 and p99 only")
    threshold_values = {
        name: _number(thresholds.get(name), f"candidate_thresholds_ms.{name}")
        for name in QUANTILES
    }

    rows = _attempts(attempts)
    seen: set[str] = set()
    counts = Counter()
    lower_values: list[int | float] = []
    ack_values: list[int | float] = []
    for row in rows:
        attempt_id = _text(row.get("attempt_id"), "attempt_id")
        if attempt_id in seen:
            raise ValueError("duplicate attempt_id")
        seen.add(attempt_id)
        outcome = _text(row.get("outcome"), "outcome")
        if outcome not in OUTCOMES:
            raise ValueError("invalid outcome")
        counts[outcome] += 1
        if outcome == "acknowledged":
            ack_ms = _number(row.get("ack_ms"), "ack_ms")
            lower_values.append(ack_ms)
            ack_values.append(ack_ms)
        elif outcome in {"timeout", "loss"}:
            lower_values.append(_number(row.get("waited_ms"), "waited_ms"))

    eligible = len(lower_values)
    if eligible == 0:
        raise ValueError("baseline has no eligible new commands")

    ordered_lowers = sorted(lower_values)
    ordered_acks = sorted(ack_values)
    quantiles: dict[str, dict[str, Any]] = {}
    for name, percentile in QUANTILES.items():
        rank = (percentile * eligible + 99) // 100
        lower = ordered_lowers[rank - 1]
        upper = ordered_acks[rank - 1] if rank <= len(ordered_acks) else None
        threshold = threshold_values[name]
        if lower > threshold:
            status = "definitely_exceeded"
        elif upper is not None and upper <= threshold:
            status = "definitely_met"
        else:
            status = "unresolved"
        quantiles[name] = {
            "rank": rank,
            "lower_ms": lower,
            "upper_ms": upper,
            "candidate_threshold_ms": threshold,
            "status": status,
        }

    return {
        "run_id": run_id,
        "eligible_new_commands": eligible,
        "counts": {
            "acknowledged": counts["acknowledged"],
            "timeout": counts["timeout"],
            "loss": counts["loss"],
            "conflict": counts["conflict"],
            "decline": counts["decline"],
            "retry": counts["retry"],
        },
        "quantiles": quantiles,
    }
