"""Offline GB-T11.S1 trial latency checks for synthetic five-minute windows.

Board opens measure launch to usable board. Peer echoes measure only the
collaborative edit's fixed peer, on the sender's clock. The caller supplies
these observations separately from durable receipts and T12 workload data.
"""

from dataclasses import dataclass

from scripts.verification.t11_histogram_bounds import (
    MAX_SAFE_INTEGER,
    QuantileInterval,
    classify,
    quantile_interval,
)


WINDOW_MS = 5 * 60_000
MAX_WINDOWS = 10_000
# Inclusive p95 and p99 trial limits from GB-T11.S1, "Latency/capacity".
_TRIAL_LIMITS_MS = {
    ("board_open", "cold"): (3000, 5000),
    ("board_open", "warm"): (3000, 5000),
    ("peer_echo", "collaborative"): (250, 500),
}


@dataclass(frozen=True)
class LatencyWindow:
    """One histogram for first attempts in [start_utc_ms, end_utc_ms).

    Use synthetic deployment and workload profile names. Set closed only
    after the window and observation deadlines have elapsed. Complete means
    known coverage with no observation loss or unresolved eligibility.
    Supply the expected sample count independently of the histogram total,
    which includes overflow beyond the last cumulative bucket.
    """

    deployment: str
    profile: str
    journey: str
    cohort: str
    start_utc_ms: int
    end_utc_ms: int
    closed: bool
    complete: bool
    in_profile: bool
    buckets_ms: tuple[int, ...]
    counts: tuple[int, ...]
    total: int
    expected_count: int

    @property
    def scope(self) -> tuple[str, str, str, str]:
        return self.deployment, self.profile, self.journey, self.cohort


@dataclass(frozen=True)
class PercentileVerdict:
    trial_limit_ms: int
    minimum_samples: int
    interval: QuantileInterval | None
    verdict: str
    sustained_breach: bool


@dataclass(frozen=True)
class WindowVerdict:
    window: LatencyWindow
    p95: PercentileVerdict
    p99: PercentileVerdict


def _integer(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _window_key(row):
    if type(row) is not LatencyWindow:
        raise ValueError("invalid latency window")
    if (any(type(name) is not str or not 1 <= len(name) <= 128 or not name.strip()
            for name in row.scope) or (row.journey, row.cohort) not in _TRIAL_LIMITS_MS):
        raise ValueError("invalid latency scope")
    if (not _integer(row.start_utc_ms) or not _integer(row.end_utc_ms)
            or row.start_utc_ms % WINDOW_MS or row.end_utc_ms != row.start_utc_ms + WINDOW_MS):
        raise ValueError("expected an aligned five-minute UTC window")
    if (any(type(flag) is not bool for flag in (row.closed, row.complete, row.in_profile))
            or not _integer(row.expected_count) or not _integer(row.total)
            or row.total > row.expected_count
            or type(row.buckets_ms) is not tuple or type(row.counts) is not tuple):
        raise ValueError("invalid observation evidence")
    return row.scope, row.start_utc_ms


def _percentile(row, percentile, limit, minimum, previous):
    interval = quantile_interval(row.buckets_ms, row.counts, row.total, percentile)
    if (not row.closed or not row.complete or not row.in_profile
            or row.total != row.expected_count or row.total < minimum):
        return PercentileVerdict(limit, minimum, interval, "insufficient_evidence", False)

    verdict = classify(interval, limit)
    if verdict == "definitely_above":
        verdict = "definitely_over"
    sustained = (verdict == "definitely_over" and previous is not None
                 and previous.verdict == "definitely_over")
    return PercentileVerdict(limit, minimum, interval, verdict, sustained)


def evaluate_t11_latency_windows_v1(
    windows: list[LatencyWindow] | tuple[LatencyWindow, ...],
    *,
    minimum_p95: int,
    minimum_p99: int,
) -> tuple[WindowVerdict, ...]:
    """Return one result per supplied window in scope and UTC order.

    Require two adjacent, evaluable windows over the same trial limit for
    a sustained breach. Gaps, insufficient evidence and indeterminate bounds
    break that percentile's streak. Intervals describe observed samples only.
    Exact replays count once. Invalid evidence, conflicting replays or a
    change of bucket layout within a series raise ValueError for the batch.
    """
    if type(windows) not in (list, tuple) or len(windows) > MAX_WINDOWS:
        raise ValueError("invalid latency batch")
    if any(not _integer(n) or n == 0 for n in (minimum_p95, minimum_p99)):
        raise ValueError("positive minimum counts required")

    results = []
    previous = None
    for row in sorted(windows, key=_window_key):
        if previous and previous.window.scope != row.scope:
            previous = None
        adjacent = previous is not None and previous.window.end_utc_ms == row.start_utc_ms
        p95, p99 = _TRIAL_LIMITS_MS[row.journey, row.cohort]
        # Validate even an apparent replay. Python equality can equate a
        # malformed float or boolean count with a valid integer.
        result = WindowVerdict(
            row,
            _percentile(row, "0.95", p95, minimum_p95, previous.p95 if adjacent else None),
            _percentile(row, "0.99", p99, minimum_p99, previous.p99 if adjacent else None),
        )
        if previous and previous.window.start_utc_ms == row.start_utc_ms:
            if previous.window != row:
                raise ValueError("conflicting latency windows")
            continue
        if previous and previous.window.buckets_ms != row.buckets_ms:
            raise ValueError("inconsistent histogram layout")
        results.append(result)
        previous = result
    return tuple(results)
