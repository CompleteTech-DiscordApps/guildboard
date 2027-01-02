"""Compare synthetic offers for GB-T11.02.02.T1 and GB-T12.04.01.V1.

This fixture describes supplied observations only. It does not generate load,
qualify the runs, or evaluate performance budgets.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from sys import float_info
from typing import Any

from scripts.verification import t12_receipt_codec as codec
from scripts.verification.t12_load_statistics import OUTCOMES, Observation
from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000
MAX_METRICS = 32
_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
_Identity = tuple[int, int, int, int]
_Row = tuple[Offer, Observation]


@dataclass(frozen=True)
class LoadRun:
    """One caller-scoped run with a single observation per scheduled offer."""

    candidate_sha: str
    run_id: str
    rows: Sequence[_Row]


def _instant(value: datetime) -> timedelta:
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("expected a timezone-aware timestamp")
    return value - _EPOCH


def _valid_label(value: object) -> bool:
    return type(value) is str and len(value) <= 96 and bool(value.strip())


def _validate_observation(obs: Observation, names: set[str]) -> None:
    offered = _instant(obs.offered_at)
    started = _instant(obs.started_at) if obs.started_at is not None else None
    if started is not None and started < offered:
        raise ValueError("start precedes offer")
    if obs.completed_at is not None and (started is None or _instant(obs.completed_at) < started):
        raise ValueError("completion requires a preceding start")
    if obs.outcome is not None and (not _valid_label(obs.outcome) or obs.outcome not in OUTCOMES):
        raise ValueError("invalid outcome")
    if not isinstance(obs.metrics_ms, Mapping) or len(obs.metrics_ms) > MAX_METRICS:
        raise ValueError("expected a bounded metric mapping")
    for name, value in obs.metrics_ms.items():
        if not _valid_label(name):
            raise ValueError("invalid metric name")
        if value is not None and (
            type(value) not in (int, float) or not 0 <= value <= float_info.max
        ):
            raise ValueError("expected a finite nonnegative metric")
        names.add(name)
        if len(names) > MAX_METRICS:
            raise ValueError("too many distinct metrics across runs")


def _index(rows: Sequence[_Row], names: set[str]) -> dict[_Identity, _Row]:
    if type(rows) not in (list, tuple) or len(rows) > MAX_ROWS:
        raise ValueError("rows must be a bounded list or tuple")
    indexed = {}
    for row in rows:
        if type(row) is not tuple or len(row) != 2:
            raise ValueError("expected an Offer and Observation pair")
        offer, obs = row
        if not isinstance(offer, Offer) or not isinstance(obs, Observation):
            raise ValueError("expected an Offer and Observation pair")
        key = (offer.guild_index, offer.board_index, offer.editor_index, offer.sequence)
        if any(type(n) is not int or not 0 <= n < 2**63
               for n in (*key, offer.deadline_ns, offer.payload_bytes)):
            raise ValueError("invalid offer identity, deadline or payload size")
        if not _valid_label(offer.operation):
            raise ValueError("invalid offer operation")
        if key in indexed:
            raise ValueError("duplicate scoped offer identity")
        _validate_observation(obs, names)
        indexed[key] = row
    return indexed


def _metric_summary(
    name: str, successes: list[tuple[Observation, Observation]], comparable: int
) -> dict[str, Any]:
    exclusions = {
        "not_both_successful": comparable - len(successes),
        "missing_first": 0, "missing_second": 0, "missing_both": 0,
    }
    differences = []
    for first, second in successes:
        before = first.metrics_ms.get(name)
        after = second.metrics_ms.get(name)
        if before is None and after is None:
            exclusions["missing_both"] += 1
        elif before is None:
            exclusions["missing_first"] += 1
        elif after is None:
            exclusions["missing_second"] += 1
        else:
            # Normalize numeric ties, including signed zero, before ranking.
            delta = after - before
            differences.append(float(delta) if delta else 0.0)

    differences.sort()
    count = len(differences)

    def nearest_rank(percentile: int) -> float | None:
        if not count:
            return None
        rank = (percentile * count + 99) // 100
        return differences[rank - 1]

    return {
        "sample_count": count,
        "excluded_count": comparable - count,
        "exclusions": exclusions,
        "min_ms": differences[0] if count else None,
        "p50_ms": nearest_rank(50),
        "p95_ms": nearest_rank(95),
        "p99_ms": nearest_rank(99),
        "max_ms": differences[-1] if count else None,
    }


def compare_paired_runs(first: LoadRun, second: LoadRun) -> dict[str, Any]:
    """Compare two distinct runs of one candidate, using all supplied rows.

    The caller supplies the measurement window for each run as at most MAX_ROWS
    (Offer, Observation) tuples. Offer.deadline_ns is already relative to the
    schedule origin. Observation timestamps are checked only within their row.

    Each comparable identity contributes one outcome transition. For each of
    at most MAX_METRICS names across the runs, sample_count + excluded_count
    equals the comparable count. Missing-value exclusions cover double successes
    only. Negative differences mean the second measurement was smaller.
    """
    for run in (first, second):
        if not isinstance(run, LoadRun):
            raise ValueError("expected a LoadRun")
        codec.hex_value(run.candidate_sha, 40)
        codec.token(run.run_id)
    if first.candidate_sha != second.candidate_sha:
        raise ValueError("mixed candidate revisions")
    if first.run_id == second.run_id:
        raise ValueError("run IDs must be distinct")

    names: set[str] = set()
    left = _index(first.rows, names)
    right = _index(second.rows, names)
    transitions: Counter[tuple[str, str]] = Counter()
    successes = []
    changed = 0
    for key, (offer, before) in left.items():
        if key not in right:
            continue
        other, after = right[key]
        if (offer.operation != other.operation or offer.payload_bytes != other.payload_bytes
                or offer.deadline_ns != other.deadline_ns):
            changed += 1
            continue
        transitions[before.outcome or "missing", after.outcome or "missing"] += 1
        if before.outcome == after.outcome == "success":
            successes.append((before, after))

    comparable = sum(transitions.values())
    shared = changed + comparable
    return {
        "evidence_class": "fixture",
        "candidate_sha": first.candidate_sha,
        "first_run_id": first.run_id,
        "second_run_id": second.run_id,
        "population": {
            "first_offered": len(left), "second_offered": len(right),
            "first_only": len(left) - shared, "second_only": len(right) - shared,
            "changed": changed, "comparable": comparable, "both_successful": len(successes),
        },
        "transitions": [
            {"from": before, "to": after, "count": count}
            for (before, after), count in sorted(transitions.items())
        ],
        "difference_definition": "second_ms - first_ms",
        "metrics": {
            name: _metric_summary(name, successes, comparable) for name in sorted(names)
        },
    }
