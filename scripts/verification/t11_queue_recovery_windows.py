"""Assess caller-configured T11 queue recovery from versioned observations.

This is a pure offline observer. It does not choose a recovery threshold,
persist investigation state, or send alerts.
"""

from dataclasses import dataclass


MAX_SAFE_INTEGER = 2**53 - 1
MAX_WINDOWS = 10_000


@dataclass(frozen=True)
class QueueWindowV1:
    """One closed queue window and its comparable rejection-counter endpoints."""

    schema_version: int
    queue_class: str
    profile: str
    start_utc_ms: int
    end_utc_ms: int
    observed_at_utc_ms: int
    complete: bool
    depth: int
    rejection_counter: str
    counter_epoch: str
    rejection_start: int
    rejection_end: int


@dataclass(frozen=True)
class QueueRecoveryResult:
    """Trailing per-class streak and reasons an investigation stays unresolved."""

    queue_class: str
    qualifying_streak: int
    required_consecutive_windows: int
    recovered: bool
    unresolved_reasons: tuple[str, ...]


def _integer(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _name(value):
    return type(value) is str and 1 <= len(value) <= 128 and bool(value.strip())


def _window_key(row):
    if type(row) is not QueueWindowV1:
        raise ValueError("invalid queue window")
    if row.schema_version != 1 or type(row.schema_version) is not int:
        raise ValueError("unsupported queue window version")
    if not all(_name(value) for value in
               (row.queue_class, row.profile, row.rejection_counter, row.counter_epoch)):
        raise ValueError("invalid queue window identity")
    if (not _integer(row.start_utc_ms) or not _integer(row.end_utc_ms)
            or row.end_utc_ms <= row.start_utc_ms
            or not _integer(row.observed_at_utc_ms)
            or row.observed_at_utc_ms < row.end_utc_ms):
        raise ValueError("invalid queue window time")
    if type(row.complete) is not bool or not _integer(row.depth):
        raise ValueError("invalid queue coverage or depth")
    if not _integer(row.rejection_start) or not _integer(row.rejection_end):
        raise ValueError("invalid rejection counter endpoint")
    return row.queue_class, row.start_utc_ms


def evaluate_t11_queue_recovery_v1(
    windows: list[QueueWindowV1] | tuple[QueueWindowV1, ...],
    *,
    recovery_depth: int,
    capacity: int,
    required_consecutive_windows: int,
    now_utc_ms: int,
    freshness_ms: int,
) -> tuple[QueueRecoveryResult, ...]:
    """Return one trailing recovery assessment per independently observed class.

    A window qualifies when its complete evidence is fresh, depth is at or
    below the caller's recovery depth, and a stable counter reports no
    rejections between its endpoints. Identical replays count once; conflicting
    replays are rejected. Gaps, profile changes, counter identity/epoch changes,
    resets, and ineligible windows break continuity. A valid window after a
    continuity break can begin a new streak.
    """
    if type(windows) not in (list, tuple) or len(windows) > MAX_WINDOWS:
        raise ValueError("invalid queue window batch")
    if (not _integer(recovery_depth) or not _integer(capacity) or capacity == 0
            or recovery_depth > capacity):
        raise ValueError("recovery depth must be within positive capacity")
    if (not _integer(required_consecutive_windows) or required_consecutive_windows == 0
            or not _integer(now_utc_ms) or not _integer(freshness_ms)
            or freshness_ms == 0):
        raise ValueError("invalid recovery window configuration")

    ordered = sorted(windows, key=_window_key)
    unique = []
    for row in ordered:
        if unique and _window_key(unique[-1]) == _window_key(row):
            if unique[-1] != row:
                raise ValueError("conflicting queue window replay")
            continue
        unique.append(row)

    results = []
    for queue_class in sorted({row.queue_class for row in unique}):
        rows = [row for row in unique if row.queue_class == queue_class]
        streak = 0
        previous = None
        reasons = []
        for row in rows:
            current_reasons = []
            if previous is not None:
                if row.start_utc_ms != previous.end_utc_ms:
                    current_reasons.append("window_gap")
                if row.profile != previous.profile:
                    current_reasons.append("profile_changed")
                if (row.rejection_counter != previous.rejection_counter
                        or row.counter_epoch != previous.counter_epoch):
                    current_reasons.append("counter_restarted")
                elif row.start_utc_ms == previous.end_utc_ms:
                    if row.rejection_start > previous.rejection_end:
                        current_reasons.append("saturation_rejections")
                    elif row.rejection_start < previous.rejection_end:
                        current_reasons.append("counter_reset")
            if not row.complete:
                current_reasons.append("coverage_incomplete")
            if row.observed_at_utc_ms > now_utc_ms or now_utc_ms - row.observed_at_utc_ms > freshness_ms:
                current_reasons.append("stale_evidence")
            if row.depth > recovery_depth:
                current_reasons.append("depth_above_recovery_level")
            if row.rejection_end < row.rejection_start:
                current_reasons.append("counter_reset")
            elif row.rejection_end > row.rejection_start:
                current_reasons.append("saturation_rejections")

            continuity_break = any(reason in current_reasons for reason in
                                   ("window_gap", "profile_changed", "counter_restarted"))
            if continuity_break or current_reasons:
                streak = 0
            if not current_reasons:
                streak += 1
            previous = row
            for reason in current_reasons:
                if reason not in reasons:
                    reasons.append(reason)
            if streak >= required_consecutive_windows:
                reasons = []

        recovered = streak >= required_consecutive_windows
        if not recovered:
            if "insufficient_consecutive_windows" not in reasons:
                reasons.append("insufficient_consecutive_windows")
        results.append(QueueRecoveryResult(
            queue_class=queue_class,
            qualifying_streak=streak,
            required_consecutive_windows=required_consecutive_windows,
            recovered=recovered,
            unresolved_reasons=() if recovered else tuple(dict.fromkeys(reasons)),
        ))
    return tuple(results)
