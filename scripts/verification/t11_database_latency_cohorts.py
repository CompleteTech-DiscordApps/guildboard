"""Correlate synthetic command durations with observed database health.

This offline diagnostic consumes the spans from evaluate_t11_database_health_v1.
It neither probes a database nor establishes the cause of any command outcome.
"""

from bisect import bisect_left
from dataclasses import dataclass
from operator import attrgetter

from scripts.verification.t11_database_health import (
    HEALTHY, MAX_INTERVAL_MS, MAX_READINGS, UNHEALTHY, UNKNOWN as UNOBSERVED,
)
from scripts.verification.t11_histogram_bounds import MAX_SAFE_INTEGER


MAX_OPERATIONS = 100_000
# Each reading can introduce one state change and one expiry.
MAX_SPANS = 2 * MAX_READINGS + 1
_COHORTS = (HEALTHY, UNHEALTHY, "transition", "unknown")
# The fixed operation_latency outcome domain in apps/api/src/operational-metrics.ts.
_OUTCOMES = (
    "success", "dependency_unavailable", "saturated",
    "deadline_elapsed", "commit_unknown", "coverage_unknown",
)
_REQUIRED_FIELDS = {"start_ms", "clock_aligned", "outcome"}
_OPERATION_FIELDS = _REQUIRED_FIELDS | {"end_ms"}
_SPAN_END = attrgetter("end_ms")


@dataclass(frozen=True)
class _ObservedSpan:
    end_ms: int
    state: str
    state_since: int
    observed_since: int


def _valid_ms(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _index(spans):
    """Remember how far each state and uninterrupted observation extend back."""
    if type(spans) not in (list, tuple) or len(spans) > MAX_SPANS:
        raise ValueError("invalid health timeline")

    observed = []
    previous_end = 0
    for span in spans:
        if type(span) is not dict or span.keys() != {"start_ms", "end_ms", "state"}:
            raise ValueError("invalid health span")
        start, end, state = span["start_ms"], span["end_ms"], span["state"]
        if (not _valid_ms(start) or not _valid_ms(end) or not previous_end <= start < end
                or type(state) is not str or state not in (HEALTHY, UNHEALTHY, UNOBSERVED)):
            raise ValueError("invalid health span")
        previous_end = end
        if state == UNOBSERVED:
            continue

        # An explicit unobserved span or an omitted interval breaks continuity.
        state_since = observed_since = start
        if observed and observed[-1].end_ms == start:
            previous = observed[-1]
            observed_since = previous.observed_since
            if previous.state == state:
                state_since = previous.state_since
        observed.append(_ObservedSpan(end, state, state_since, observed_since))
    if spans and previous_end - spans[0]["start_ms"] > MAX_INTERVAL_MS:
        raise ValueError("health timeline too long")
    return observed


def _cohort(observed, start, end, aligned):
    if aligned is not True or end is None or end == start:
        return "unknown"

    # For [start, end), equality belongs to the span finishing at end.
    i = bisect_left(observed, end, key=_SPAN_END)
    if i == len(observed) or start < observed[i].observed_since:
        return "unknown"
    last = observed[i]
    return last.state if start >= last.state_since else "transition"


def _summary(counts, samples):
    samples.sort()
    total, size = sum(counts.values()), len(samples)

    def nearest_rank(percent):
        if not size:
            return None
        rank = (percent * size + 99) // 100
        return samples[rank - 1]

    return {
        "operation_count": total,
        "outcome_counts": counts,
        "incomplete_count": total - size,
        "sample_count": size,
        "p50_ms": nearest_rank(50),
        "p95_ms": nearest_rank(95),
        "p99_ms": nearest_rank(99),
    }


def evaluate_t11_database_latency_cohorts_v1(spans, operations):
    """Group commands by health over their entire half-open interval.

    Pass the health result's ordered, disjoint ``spans`` and a list or tuple of
    up to MAX_OPERATIONS dictionaries. Each has ``start_ms``, ``end_ms`` (absent
    or None if incomplete), an operation latency ``outcome`` and ``clock_aligned``.
    Endpoints use nonnegative integer milliseconds on one clock per command.
    Only True declares alignment with the health timeline's epoch milliseconds.
    False or None leaves the duration usable but its health association unknown.

    The healthy and unhealthy cohorts require continuous observation of one
    state. A transition requires both states and full coverage. Any gap puts
    the command in unknown. Missing ends contribute an outcome to unknown and
    no sample. Empty intervals contribute a zero sample there. Percentiles
    include measured durations for all six operation_latency outcomes and are
    None without samples. Invalid input raises ValueError.

    Indexing is linear in spans. Each lookup is logarithmic, followed by one
    sort per cohort for exact nearest ranks.
    """
    if type(operations) not in (list, tuple) or len(operations) > MAX_OPERATIONS:
        raise ValueError("invalid operation batch")
    observed = _index(spans)
    counts = {name: dict.fromkeys(_OUTCOMES, 0) for name in _COHORTS}
    samples = {name: [] for name in _COHORTS}
    for row in operations:
        if type(row) is not dict or row.keys() not in (_REQUIRED_FIELDS, _OPERATION_FIELDS):
            raise ValueError("invalid operation fields")
        start, end = row["start_ms"], row.get("end_ms")
        outcome, aligned = row["outcome"], row["clock_aligned"]
        if (not _valid_ms(start) or (end is not None and (not _valid_ms(end) or end < start))
                or type(outcome) is not str or outcome not in _OUTCOMES
                or (aligned is not None and type(aligned) is not bool)):
            raise ValueError("invalid operation")
        cohort = _cohort(observed, start, end, aligned)
        counts[cohort][outcome] += 1
        if end is not None:
            samples[cohort].append(end - start)

    return {name: _summary(counts[name], samples[name]) for name in _COHORTS}
