"""Pair synthetic sender and peer latency observations for T12 verification.

Inputs must already belong to an upstream-qualified cohort. This module does
not measure latency, qualify a timing profile, or attribute delay to a platform.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any


MAX_ROWS = 1_000_000
KEY_FIELDS = ("board_id", "operation_id", "trial")


def _mapping(value: Any, field: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ValueError(f"invalid {field}")
    return value


def _text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"invalid {field}")
    return value


def _rows(value: Any, field: str) -> Sequence[Mapping[str, Any]]:
    if not isinstance(value, (list, tuple)) or len(value) > MAX_ROWS:
        raise ValueError(f"invalid {field}")
    rows = tuple(_mapping(row, field) for row in value)
    return rows


def _key(row: Mapping[str, Any], field: str) -> tuple[str, str, str]:
    values = tuple(_text(row.get(name), f"{field}.{name}") for name in KEY_FIELDS)
    return values  # type: ignore[return-value]


def _latency(row: Mapping[str, Any], field: str) -> int | float:
    value = row.get("latency_ms")
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value < 0):
        raise ValueError(f"invalid {field}.latency_ms")
    return value


def _observations(
    rows: Sequence[Mapping[str, Any]], *, label: str, expected: set[tuple[str, str, str]],
    time_origin: str,
) -> dict[tuple[str, str, str], int | float]:
    result: dict[tuple[str, str, str], int | float] = {}
    for row in rows:
        key = _key(row, f"{label} observation")
        if key in result:
            raise ValueError(f"duplicate {label} key")
        if key not in expected:
            raise ValueError(f"{label} observation outside expected cohort")
        if _text(row.get("time_origin"), f"{label}.time_origin") != time_origin:
            raise ValueError(f"incompatible time origin in {label} observations")
        result[key] = _latency(row, label)
    return result


def _nearest_rank(values: list[int | float], percentile: int) -> int | float | None:
    if not values:
        return None
    ordered = sorted(values)
    rank = math.ceil(percentile * len(ordered) / 100)
    return ordered[rank - 1]


def analyze_paired_latencies(
    cohort: Mapping[str, Any],
    sender_observations: Sequence[Mapping[str, Any]],
    peer_observations: Sequence[Mapping[str, Any]],
    timing_qualification: Mapping[str, Any],
) -> dict[str, Any]:
    """Join sender and peer samples inside a qualified expected population.

    Each observation has ``board_id``, ``operation_id``, ``trial``,
    ``latency_ms`` and ``time_origin`` fields. The qualification record must
    declare the same cohort and time origin with status ``qualified``. A
    negative ``peer - sender`` difference is retained and means the peer's
    measured latency was shorter for that logical operation and trial.
    """
    cohort_row = _mapping(cohort, "cohort")
    cohort_id = _text(cohort_row.get("cohort_id"), "cohort_id")
    time_origin = _text(cohort_row.get("time_origin"), "time_origin")
    expected_rows = _rows(cohort_row.get("expected"), "expected")
    expected: set[tuple[str, str, str]] = set()
    for row in expected_rows:
        key = _key(row, "expected key")
        if key in expected:
            raise ValueError("duplicate expected key")
        expected.add(key)

    qualification = _mapping(timing_qualification, "qualification")
    if (qualification.get("status") != "qualified"
            or qualification.get("cohort_id") != cohort_id
            or qualification.get("time_origin") != time_origin):
        raise ValueError("timing qualification does not match cohort")

    sender = _observations(_rows(sender_observations, "sender observations"),
                           label="sender", expected=expected, time_origin=time_origin)
    peer = _observations(_rows(peer_observations, "peer observations"),
                         label="peer", expected=expected, time_origin=time_origin)

    both: list[dict[str, Any]] = []
    counts = {"expected": len(expected), "both": 0, "sender_only": 0,
              "peer_only": 0, "neither": 0}
    differences: list[int | float] = []
    for key in sorted(expected):
        has_sender = key in sender
        has_peer = key in peer
        if has_sender and has_peer:
            counts["both"] += 1
            difference = peer[key] - sender[key]
            differences.append(difference)
            both.append({"board_id": key[0], "operation_id": key[1], "trial": key[2],
                         "sender_ms": sender[key], "peer_ms": peer[key],
                         "difference_ms": difference})
        elif has_sender:
            counts["sender_only"] += 1
        elif has_peer:
            counts["peer_only"] += 1
        else:
            counts["neither"] += 1

    distribution = {
        "count": len(differences),
        "min": min(differences) if differences else None,
        "p50": _nearest_rank(differences, 50),
        "p95": _nearest_rank(differences, 95),
        "p99": _nearest_rank(differences, 99),
        "max": max(differences) if differences else None,
    }
    return {
        "cohort_id": cohort_id,
        "time_origin": time_origin,
        "difference_definition": "peer_ms - sender_ms",
        "population": counts,
        "samples": both,
        "distribution_ms": distribution,
    }
