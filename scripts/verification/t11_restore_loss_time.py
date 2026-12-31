"""Summarize synthetic time bounds for missing restore acknowledgments."""

from dataclasses import dataclass
from datetime import datetime, timezone

from scripts.verification.t11_restore_observations import Comparison, Row


@dataclass(frozen=True)
class TimeInterval:
    """Inclusive uncertainty interval for one independently supplied time."""

    earliest: datetime
    latest: datetime


@dataclass(frozen=True)
class TimedMissing:
    """Identity-free time result for one positionally missing row."""

    ordinal: int
    earliest_age_us: int | None
    latest_age_us: int | None
    bound_status: str


@dataclass(frozen=True)
class TimeLossReport:
    """Time summary kept separate from the original positional comparison."""

    comparison: Comparison
    missing: tuple[TimedMissing, ...]
    definite_breaches: int
    possible_breaches: int
    unmeasured: int


def _validate_interval(name: str, interval: TimeInterval) -> None:
    if not isinstance(interval, TimeInterval):
        raise ValueError(f"{name} must be a TimeInterval")
    for value in (interval.earliest, interval.latest):
        if (not isinstance(value, datetime) or value.tzinfo is None
                or value.utcoffset() is None):
            raise ValueError(f"{name} endpoints must be timezone-aware datetimes")
    if _as_utc(interval.earliest) > _as_utc(interval.latest):
        raise ValueError(f"{name} interval is reversed")


def _as_utc(value: datetime) -> datetime:
    """Return an aware datetime on the UTC timeline for elapsed-time work."""
    return value.astimezone(timezone.utc)


def _microseconds(delta) -> int:
    return ((delta.days * 86400 + delta.seconds) * 1_000_000
            + delta.microseconds)


def summarize_time(comparison: Comparison, commit_times: dict[tuple[str, ...], TimeInterval],
                   fault_time: TimeInterval, trial_bound_us: int | None) -> TimeLossReport:
    """Add age intervals for missing rows without changing positional findings.

    ``commit_times`` maps full row identities to independent commit-time
    intervals. ``fault_time`` brackets the fault. A missing witness, or an
    unavailable bound, is reported as unmeasured. Age is clamped to zero when
    the supplied intervals overlap; a commit definitely after the fault is
    rejected as contradictory chronology.
    """
    if not isinstance(comparison, Comparison):
        raise ValueError("comparison must be a Comparison")
    if not isinstance(commit_times, dict):
        raise ValueError("commit_times must be a dict")
    _validate_interval("fault_time", fault_time)
    if trial_bound_us is not None and (type(trial_bound_us) is not int or trial_bound_us < 0):
        raise ValueError("trial_bound_us must be a non-negative integer or None")
    for identity, interval in commit_times.items():
        if (not isinstance(identity, tuple) or len(identity) != 5
                or not all(isinstance(part, str) and part for part in identity)):
            raise ValueError("commit time keys must be full row identities")
        _validate_interval("commit time", interval)
        if _as_utc(interval.earliest) > _as_utc(fault_time.latest):
            raise ValueError("commit interval is definitely after fault interval")

    entries = []
    definite = possible = unmeasured = 0
    for ordinal, row in enumerate(comparison.missing, 1):
        if not isinstance(row, Row):
            raise ValueError("comparison contains an invalid missing row")
        interval = commit_times.get(row.identity)
        if interval is None or trial_bound_us is None:
            entries.append(TimedMissing(ordinal, None, None, "unmeasured"))
            unmeasured += 1
            continue
        earliest_age = max(0, _microseconds(
            _as_utc(fault_time.earliest) - _as_utc(interval.latest)))
        latest_age = max(0, _microseconds(
            _as_utc(fault_time.latest) - _as_utc(interval.earliest)))
        if earliest_age > trial_bound_us:
            status = "definite_breach"
            definite += 1
        elif latest_age > trial_bound_us:
            status = "possible_breach"
            possible += 1
        else:
            status = "within_bound"
        entries.append(TimedMissing(ordinal, earliest_age, latest_age, status))
    return TimeLossReport(comparison, tuple(entries), definite, possible, unmeasured)
