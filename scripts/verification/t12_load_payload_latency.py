"""Compare offered synthetic edit sizes with coverage of successful latency samples.

This offline fixture uses declared byte counts only. It generates no payloads
and applies no production size limit or performance target.
"""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from scripts.verification.t12_load_offer_coverage import MAX_ROWS, _identity, _valid_offer
from scripts.verification.t12_load_statistics import Observation, summarize_run
from scripts.verification.t12_offered_schedule import Offer


_Row = tuple[Offer, Observation]


def _observations(rows: Sequence[_Row]) -> list[Observation]:
    """Check scoped identities across the whole run, including warmup."""
    if type(rows) not in (list, tuple) or len(rows) > MAX_ROWS:
        raise ValueError("rows must be a bounded list or tuple")
    seen = set()
    observations = []
    for index, row in enumerate(rows):
        if type(row) is not tuple or len(row) != 2:
            raise ValueError(f"row {index} must pair an Offer and Observation")
        offer, observation = row
        _valid_offer(offer, index)
        key = _identity(offer)
        if key in seen:
            raise ValueError(f"row {index} duplicates a scoped offer")
        seen.add(key)
        observations.append(observation)
    return observations


def _summary(rows: list[_Row], metric: str) -> dict[str, int | float | None]:
    offered_bytes = unfinished = failed = unknown = missing = 0
    samples = []
    for offer, observation in rows:
        offered_bytes += offer.payload_bytes
        if observation.completed_at is None:
            unfinished += 1
        elif observation.outcome is None:
            unknown += 1
        elif observation.outcome != "success":
            failed += 1
        else:
            value = observation.metrics_ms.get(metric)
            if value is None:
                missing += 1
            else:
                samples.append(float(value))

    samples.sort()
    count = len(samples)

    def nearest_rank(percentile: int) -> float | None:
        rank = (percentile * count + 99) // 100
        return samples[rank - 1] if count else None

    return {
        "offered": len(rows),
        "offered_bytes": offered_bytes,
        "unfinished": unfinished,
        "failed": failed,
        "unknown_outcome": unknown,
        "successful": count + missing,
        "sample_count": count,
        "missing_count": missing,
        "sample_fraction": count / len(rows) if rows else None,
        "p95_ms": nearest_rank(95),
        "p99_ms": nearest_rank(99),
    }


def summarize_payload_latency(
    rows: Sequence[_Row],
    *,
    byte_boundaries: Sequence[int],
    metric: str,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    run_ended_at: datetime,
) -> dict[str, Any]:
    """Group offers by payload bytes, starting a new band at each cutoff.

    Bands cover [0, first), ..., [last, infinity). No cutoffs gives one band.
    Each (guild, board, editor, sequence) may occur once. Observation offer
    time selects the measured window, including both warmup end and run end.

    Unfinished offers have no completion time. Completed offers without an
    outcome stay separate from explicit failures. Only completed successes
    supply samples, with an absent key or None counted as missing. Compare
    each band's sample_fraction (samples per offer) to the pooled fraction
    to see which sizes are underrepresented in the latency distribution.
    """
    if not isinstance(metric, str) or not metric.strip():
        raise ValueError("metric must be a nonempty name")
    if type(byte_boundaries) not in (list, tuple) or len(byte_boundaries) > MAX_ROWS:
        raise ValueError("byte_boundaries must be a bounded list or tuple")
    previous = 0
    for boundary in byte_boundaries:
        if type(boundary) is not int or boundary <= previous:
            raise ValueError("byte boundaries must be strictly increasing positive integers")
        previous = boundary

    # Validate the window and every observation before excluding any rows.
    try:
        summarize_run(
            _observations(rows),
            run_started_at=run_started_at,
            warmup_ended_at=warmup_ended_at,
            run_ended_at=run_ended_at,
        )
    except (TypeError, OverflowError) as error:
        raise ValueError("invalid observation or unrepresentable timing") from error

    measured = [row for row in rows if row[1].offered_at >= warmup_ended_at]
    groups: list[list[_Row]] = [[] for _ in range(len(byte_boundaries) + 1)]
    for row in measured:
        groups[bisect_right(byte_boundaries, row[0].payload_bytes)].append(row)

    bands = []
    lower = 0
    for group, upper in zip(groups, (*byte_boundaries, None)):
        bands.append({
            "minimum_bytes": lower,
            "maximum_bytes_exclusive": upper,
            **_summary(group, metric),
        })
        lower = upper
    return {
        "evidence_class": "fixture",
        "metric": metric,
        "bands": bands,
        "pooled": _summary(measured, metric),
    }
