"""Pure accounting for T11 journeys whose observation deadline is pending.

The helper assigns each journey to the half-open UTC window containing its
first attempt. Deadline arithmetic uses only supplied durations from that
journey's monotonic domain; wall-clock timestamps are used only for assignment.
"""

from collections.abc import Mapping

MAX_JOURNEYS = 100_000


def _utc_ms(value):
    return type(value) is int and value >= 0


def _duration(value):
    return value is None or (type(value) is int and value >= 0)


def finalize_t11_window_v1(window_start_utc_ms, window_end_utc_ms, journeys):
    """Report deadline state for journeys first attempted in one UTC window.

    A window is half-open: ``[window_start_utc_ms, window_end_utc_ms)``.
    ``journeys`` is a bounded list or tuple of mappings with exactly ``id``,
    ``first_attempt_utc_ms``, ``remaining_deadline_ms`` and
    ``elapsed_since_boundary_ms``. The last two values are durations captured
    in that journey's own monotonic domain. ``None`` means clock evidence is
    missing. A retry does not create or move a journey; only its first attempt
    controls assignment. This function does not classify journey outcomes or
    apply an alert/deadline profile.
    """
    if (not _utc_ms(window_start_utc_ms) or not _utc_ms(window_end_utc_ms)
            or window_start_utc_ms >= window_end_utc_ms):
        raise ValueError("invalid reporting window")
    if not isinstance(journeys, (list, tuple)) or len(journeys) > MAX_JOURNEYS:
        raise ValueError("invalid journeys")

    seen = set()
    relevant = []
    for journey in journeys:
        if not isinstance(journey, Mapping) or set(journey) != {
                "id", "first_attempt_utc_ms", "remaining_deadline_ms",
                "elapsed_since_boundary_ms"}:
            raise ValueError("invalid journey")
        identity = journey["id"]
        first_attempt = journey["first_attempt_utc_ms"]
        remaining = journey["remaining_deadline_ms"]
        elapsed = journey["elapsed_since_boundary_ms"]
        if (type(identity) is not str or not identity or len(identity) > 128
                or identity in seen or not _utc_ms(first_attempt)
                or not _duration(remaining) or not _duration(elapsed)):
            raise ValueError("invalid journey evidence")
        seen.add(identity)
        if window_start_utc_ms <= first_attempt < window_end_utc_ms:
            relevant.append((remaining, elapsed))

    unresolved = sum(1 for remaining, elapsed in relevant
                     if remaining is None or elapsed is None)
    outstanding = sum(1 for remaining, elapsed in relevant
                      if remaining is None or elapsed is None or elapsed < remaining)
    return {
        "window_start_utc_ms": window_start_utc_ms,
        "window_end_utc_ms": window_end_utc_ms,
        "journey_count": len(relevant),
        "outstanding_count": outstanding,
        "unresolved_count": unresolved,
        "all_relevant_deadlines_elapsed": outstanding == 0,
    }
