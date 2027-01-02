"""Observe associations between synthetic backup staging and board write timing.

GB-T11.02.02.T1 fixture only. No backup, workload generation, scheduling,
capacity verdict or causal attribution. All inputs are supplied independently.
"""

from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass, field

from scripts.verification.t11_database_health import MAX_INTERVAL_MS
from scripts.verification.t11_histogram_bounds import MAX_SAFE_INTEGER
from scripts.verification.t12_load_statistics import OUTCOMES


MAX_PHASES = 10_000
MAX_OPERATIONS = 100_000
# T12 validation matrix and the additional ADR 0401 workload.
PROFILES = ("small", "baseline", "stress", "hot-board")
COHORTS = ("inside", "crossing", "outside", "unclassifiable")
QUANTILES = (50, 95, 99)
OUTCOME_NAMES = tuple(sorted(OUTCOMES))


@dataclass(frozen=True)
class Stamp:
    """Integer milliseconds and a synthetic clock epoch, changed on any reset."""

    ms: int
    clock: int


@dataclass(frozen=True)
class Phase:
    """Paired observations of one staging phase of one job, including retries."""

    start: Stamp | None
    end: Stamp | None


@dataclass(frozen=True)
class Operation:
    """One offered write. Timing and T12 outcome may be missing independently."""

    profile: str
    start: Stamp | None
    end: Stamp | None
    outcome: str | None


def _validate_pair(start, end):
    for stamp in (start, end):
        if stamp is not None and (
            type(stamp) is not Stamp
            or type(stamp.ms) is not int or not 0 <= stamp.ms <= MAX_SAFE_INTEGER
            or type(stamp.clock) is not int or not 0 <= stamp.clock <= MAX_SAFE_INTEGER
        ):
            raise ValueError("invalid clock observation")
    if start and end and start.clock == end.clock and start.ms > end.ms:
        raise ValueError("reversed interval")


class _Coverage:
    """Index individual phase boundaries and the elapsed time of their union."""

    def __init__(self, spans):
        self.starts = []
        self.ends = []
        self.totals = []
        right = self.total = 0
        for start, end in sorted(spans):
            # A contained phase adds neither coverage nor a new containment
            # match. Merge the overlap, adding only the newly covered suffix.
            if end <= right:
                continue
            self.total += end - max(start, right)
            right = end
            self.starts.append(start)
            self.ends.append(end)
            self.totals.append(self.total)

    def _through(self, ms):
        i = bisect_right(self.starts, ms) - 1
        if i < 0:
            return 0
        return self.totals[i] - max(0, self.ends[i] - ms)

    def overlap(self, start, end):
        return self._through(end) - self._through(start)

    def cohort(self, start, end):
        # Ends increase with starts, so this candidate reaches furthest.
        i = bisect_right(self.starts, start) - 1
        if i >= 0 and self.ends[i] >= end:
            return "inside"
        return "crossing" if self.overlap(start, end) else "outside"


def _staging(start, end, phases):
    observed, uncertain = [], []
    incomplete = unaligned = 0
    for phase in phases:
        if type(phase) is not Phase:
            raise ValueError("invalid staging phase")
        a, b = phase.start, phase.end
        _validate_pair(a, b)
        missing = a is None or b is None
        mismatch = any(t is not None and t.clock != start.clock for t in (a, b))
        incomplete += missing
        unaligned += mismatch
        # A lone aligned endpoint bounds possible exposure on one side only.
        left = max(start.ms, a.ms) if a and a.clock == start.clock else start.ms
        right = min(end.ms, b.ms) if b and b.clock == start.clock else end.ms
        if left < right:
            spans = uncertain if missing or mismatch else observed
            spans.append((left, right))
    known = _Coverage(observed)
    possible = _Coverage(observed + uncertain) if uncertain else known
    return known, possible, incomplete, unaligned


@dataclass
class _Group:
    durations: list[int] = field(default_factory=list)
    outcomes: dict[str, int] = field(default_factory=lambda: dict.fromkeys(OUTCOME_NAMES, 0))
    missing_outcomes: int = 0
    missing_starts: int = 0
    unfinished: int = 0
    exposed_ms: int = 0

    def record(self, op, duration, exposed):
        if op.outcome is None:
            self.missing_outcomes += 1
        else:
            self.outcomes[op.outcome] += 1
        self.missing_starts += op.start is None
        self.unfinished += op.start is not None and op.end is None
        if duration is not None:
            self.durations.append(duration)
            self.exposed_ms += exposed

    def summary(self):
        self.durations.sort()
        n = len(self.durations)
        outcomes = sum(self.outcomes.values())
        count = outcomes + self.missing_outcomes
        return {
            "operation_count": count,
            "missing_start_count": self.missing_starts,
            "unfinished_count": self.unfinished,
            "outcome_counts": self.outcomes,
            "missing_outcome_count": self.missing_outcomes,
            "failure_count": outcomes - self.outcomes["success"],
            "exposed_operation_ms": self.exposed_ms,
            "sample_count": n,
            "missing_latency_count": count - n,
            **{f"p{p}_ms": self.durations[(p * n - 1) // 100] if n else None
               for p in QUANTILES},
        }


def _delta(group, outside):
    result = {}
    for percentile in QUANTILES:
        key = f"p{percentile}_ms"
        a, b = group[key], outside[key]
        result[key] = a - b if a is not None and b is not None else None
    both_observed = all(row["operation_count"] > row["missing_outcome_count"]
                        for row in (group, outside))
    result["failure_count"] = (
        group["failure_count"] - outside["failure_count"] if both_observed else None
    )
    return result


def _profile(groups, spans, known, possible):
    # Count concurrent writes once for wall time. Per-cohort operation time
    # counts each write separately, including the staged part of a crossing.
    active_ms = exposed_ms = unknown_ms = right = 0
    for start, end in sorted(spans):
        start = max(start, right)
        if start < end:
            active_ms += end - start
            exposed = known.overlap(start, end)
            exposed_ms += exposed
            unknown_ms += possible.overlap(start, end) - exposed
            right = end

    cohorts = {name: group.summary() for name, group in groups.items()}
    return {
        "operation_count": sum(row["operation_count"] for row in cohorts.values()),
        "active_ms": active_ms,
        "exposed_ms": exposed_ms,
        "unknown_ms": unknown_ms,
        "cohorts": cohorts,
        "delta_from_outside": {
            name: _delta(cohorts[name], cohorts["outside"]) for name in ("inside", "crossing")
        },
    }


def evaluate_t11_staging_interference_v1(start, end, phases, operations):
    """Summarize one half-open trial on a single uninterrupted clock epoch.

    Supply a bounded list or tuple of Phase pairs across jobs and another of
    Operation rows, one per offered write including any with no observations.
    Staging is shared by all profiles. Clip phases to the trial. A write is
    inside if one phase contains it, crossing if it overlaps but no single
    phase contains it, and outside if disjoint. Keep its input position in
    classifications. Missing or foreign endpoints bound possible staging.
    If including that time could change the class, leave it unclassifiable.

    Only complete, aligned, in-trial write intervals contribute durations.
    Empty writes have a zero duration but no classifiable time. Quantiles are
    nearest ranks of observed attempt durations across all outcomes, including
    failures. Counts of observed non-success outcomes are independent of
    timing. Deltas subtract the same profile's outside value, with None for
    missing comparisons. Missing starts and unfinished writes add no duration.

    Within a profile, active_ms counts wall time covered by timed writes.
    exposed_ms and unknown_ms partition its observed and uncertain staging
    overlap. The rest is outside staging. Within a cohort, exposed_operation_ms
    sums the observed overlap of each write, so concurrent writes can add
    more than one operation-millisecond per millisecond of wall time.
    """
    _validate_pair(start, end)
    if (not start or not end or start.clock != end.clock
            or not 0 < end.ms - start.ms <= MAX_INTERVAL_MS):
        raise ValueError("invalid trial interval")
    if type(phases) not in (tuple, list) or len(phases) > MAX_PHASES:
        raise ValueError("invalid staging batch")
    if type(operations) not in (tuple, list) or len(operations) > MAX_OPERATIONS:
        raise ValueError("invalid operation batch")

    known, possible, incomplete, unaligned = _staging(start, end, phases)
    groups = defaultdict(lambda: {name: _Group() for name in COHORTS})
    spans = defaultdict(list)
    classifications = []
    for op in operations:
        if type(op) is not Operation or type(op.profile) is not str or op.profile not in PROFILES:
            raise ValueError("invalid operation or profile")
        if op.outcome is not None and (type(op.outcome) is not str or op.outcome not in OUTCOME_NAMES):
            raise ValueError("invalid operation outcome")
        a, b = op.start, op.end
        _validate_pair(a, b)
        name, duration, exposed = "unclassifiable", None, 0
        if (a and b and a.clock == b.clock == start.clock
                and start.ms <= a.ms <= b.ms <= end.ms):
            duration = b.ms - a.ms
            if duration:
                spans[op.profile].append((a.ms, b.ms))
                exposed = known.overlap(a.ms, b.ms)
                observed = known.cohort(a.ms, b.ms)
                if possible is known or observed == possible.cohort(a.ms, b.ms):
                    name = observed
        classifications.append(name)
        groups[op.profile][name].record(op, duration, exposed)

    return {
        "evidence": "fixture",
        "interpretation": "observed associations only",
        "trial_ms": end.ms - start.ms,
        "staging_ms": known.total,
        "outside_ms": end.ms - start.ms - possible.total,
        "unknown_ms": possible.total - known.total,
        "incomplete_phases": incomplete,
        "unaligned_phases": unaligned,
        "classifications": tuple(classifications),
        "profiles": {p: _profile(groups[p], spans[p], known, possible) for p in sorted(groups)},
    }
