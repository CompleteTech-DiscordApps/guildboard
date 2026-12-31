"""Exact rolling journey objective reports over classified synthetic windows.

This module consumes evidence that has already been classified. It does not
infer eligibility, outcomes, or telemetry completeness from raw events.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Iterable, Mapping


DAY_MS = 24 * 60 * 60 * 1000
MONTH_MS = 30 * DAY_MS
TARGET_NUMERATOR = 995
TARGET_DENOMINATOR = 1000


@dataclass(frozen=True)
class JourneyWindow:
    """One closed, classified half-open interval for a profile and journey."""

    start_ms: int
    end_ms: int
    profile: str
    journey: str
    good: int
    bad: int
    unknown: int = 0
    unknown_eligibility: int = 0
    coverage_complete: bool = True
    closed: bool = True


def _nonnegative_int(value: object) -> bool:
    return type(value) is int and value >= 0


def _valid_window(window: JourneyWindow) -> bool:
    return (
        type(window) is JourneyWindow
        and _nonnegative_int(window.start_ms)
        and _nonnegative_int(window.end_ms)
        and window.start_ms < window.end_ms
        and type(window.profile) is str
        and bool(window.profile)
        and type(window.journey) is str
        and window.journey in {"board_open", "edit"}
        and _nonnegative_int(window.good)
        and _nonnegative_int(window.bad)
        and _nonnegative_int(window.unknown)
        and _nonnegative_int(window.unknown_eligibility)
        and type(window.coverage_complete) is bool
        and type(window.closed) is bool
    )


def evaluate_monthly_journeys(
    windows: Iterable[JourneyWindow],
    *,
    evaluated_at_ms: int,
    minimum_volume: int | Mapping[tuple[str, str], int],
) -> list[dict[str, object]]:
    """Aggregate [evaluated_at - 30 days, evaluated_at) by profile/journey.

    Windows must tile the full period for a key to be eligible for a met
    verdict. Counts are summed as supplied, so uneven traffic is weighted by
    actual attempt count. Unknown eligible outcomes remain in the denominator;
    unknown eligibility is disclosed separately and never silently included.
    """
    if not _nonnegative_int(evaluated_at_ms):
        raise ValueError("evaluated_at_ms must be a nonnegative integer")
    if (not _nonnegative_int(minimum_volume)
            and not isinstance(minimum_volume, Mapping)):
        raise ValueError("minimum_volume must be a nonnegative integer or mapping")
    if isinstance(minimum_volume, Mapping) and any(
        not isinstance(key, tuple) or len(key) != 2 or not _nonnegative_int(value)
        for key, value in minimum_volume.items()
    ):
        raise ValueError("minimum_volume mapping must contain nonnegative integer limits")

    start_ms = evaluated_at_ms - MONTH_MS
    if start_ms < 0:
        raise ValueError("evaluated_at_ms must cover a full 30-day interval")

    grouped: dict[tuple[str, str], list[JourneyWindow]] = defaultdict(list)
    for window in windows:
        if not _valid_window(window):
            raise ValueError("invalid classified journey window")
        if window.end_ms > evaluated_at_ms and window.start_ms < evaluated_at_ms:
            # A not-yet-closed interval cannot contribute a final report.
            continue
        if window.end_ms <= start_ms or window.start_ms >= evaluated_at_ms:
            continue
        if window.start_ms < start_ms < window.end_ms:
            raise ValueError("classified journey windows must align with the rolling start")
        grouped[(window.profile, window.journey)].append(window)

    reports: list[dict[str, object]] = []
    for key in sorted(grouped):
        rows = sorted(grouped[key], key=lambda item: (item.start_ms, item.end_ms))
        good = bad = unknown = unknown_eligibility = 0
        complete = True
        cursor = start_ms
        for row in rows:
            if row.start_ms != cursor or row.end_ms > evaluated_at_ms:
                complete = False
            if row.start_ms < cursor:
                # Overlap or duplicate intervals cannot be safely counted.
                complete = False
            good += row.good
            bad += row.bad
            unknown += row.unknown
            unknown_eligibility += row.unknown_eligibility
            complete = complete and row.coverage_complete and row.closed
            cursor = row.end_ms
        complete = complete and cursor == evaluated_at_ms

        eligible = good + bad + unknown
        allowed_bad = eligible * (TARGET_DENOMINATOR - TARGET_NUMERATOR) // TARGET_DENOMINATOR
        remaining = allowed_bad - (bad + unknown)
        floor_rate_met = eligible > 0 and good * TARGET_DENOMINATOR >= eligible * TARGET_NUMERATOR
        volume_required = (
            minimum_volume.get(key)
            if isinstance(minimum_volume, Mapping)
            else minimum_volume
        )
        enough_volume = (
            volume_required is not None and eligible >= volume_required and eligible > 0
        )
        met = complete and enough_volume and unknown_eligibility == 0 and floor_rate_met
        reports.append({
            "profile": key[0],
            "journey": key[1],
            "interval_start_ms": start_ms,
            "interval_end_ms": evaluated_at_ms,
            "good": good,
            "bad": bad,
            "unknown_outcomes": unknown,
            "unknown_eligibility": unknown_eligibility,
            "eligible": eligible,
            "coverage_complete": complete,
            "minimum_volume": volume_required,
            "enough_volume": enough_volume,
            "bad_attempt_allowance": allowed_bad,
            "remaining_bad_attempt_allowance": remaining,
            "lower_bound_good_per_mille": (good * TARGET_DENOMINATOR // eligible) if eligible else None,
            "upper_bound_good_per_mille": ((good + unknown) * TARGET_DENOMINATOR // eligible) if eligible else None,
            "target_met": met,
        })
    return reports
