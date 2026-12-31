"""Build a bounded diagnostic timeline for synthetic database health readings.

This module does not probe a database or retain source identifiers. Times are
integer epoch milliseconds and the reporting interval is half open.
"""

MAX_READINGS = 10_000
MAX_INTERVAL_MS = 31 * 24 * 60 * 60 * 1_000
MAX_FRESHNESS_MS = 7 * 24 * 60 * 60 * 1_000

HEALTHY = "healthy"
UNHEALTHY = "unhealthy"
UNKNOWN = "unobserved"


def _is_time(value):
    return type(value) is int and value >= 0


def _append_span(spans, start, end, state):
    if start >= end:
        return
    if spans and spans[-1]["state"] == state and spans[-1]["end_ms"] == start:
        spans[-1]["end_ms"] = end
    else:
        spans.append({"start_ms": start, "end_ms": end, "state": state})


def evaluate_t11_database_health_v1(start_ms, end_ms, readings, freshness_ms):
    """Return state durations and spans for one bounded reporting interval.

    `readings` is a list or tuple of at most 10,000 dictionaries with exactly
    `at_ms`, `value`, and `restart`. Values are numeric 0 or 1; a restart may
    carry either value or `None`. A restart first invalidates the prior reading
    even when it also carries the new source's first value. Equal-time
    contradictory values, or a value and restart-only marker together, make
    that instant unknown. The next unambiguous value establishes state.

    A reading is current on [at_ms, at_ms + freshness_ms); expiry is unknown
    at its exact boundary. Events before the interval may provide carry-in.
    Raw input dictionaries and their values are never included in the result.
    """
    if (not _is_time(start_ms) or not _is_time(end_ms) or end_ms <= start_ms
            or end_ms - start_ms > MAX_INTERVAL_MS):
        raise ValueError("invalid reporting interval")
    if type(freshness_ms) is not int or not 1 <= freshness_ms <= MAX_FRESHNESS_MS:
        raise ValueError("invalid freshness")
    if type(readings) not in (list, tuple) or len(readings) > MAX_READINGS:
        raise ValueError("invalid readings")

    events = []
    for reading in readings:
        if type(reading) is not dict or set(reading) != {"at_ms", "value", "restart"}:
            raise ValueError("invalid reading")
        at_ms, value, restart = reading["at_ms"], reading["value"], reading["restart"]
        if not _is_time(at_ms) or at_ms >= end_ms or type(restart) is not bool:
            raise ValueError("invalid reading time or restart marker")
        if value is not None and (type(value) not in (int, float) or value not in (0, 1)):
            raise ValueError("invalid health value")
        if value is None and not restart:
            raise ValueError("missing health value")
        events.append((at_ms, value, restart))

    events.sort(key=lambda event: event[0])
    by_time = []
    for at_ms, group_iter in _group_by_time(events):
        group = list(group_iter)
        values = {value for _, value, _ in group if value is not None}
        has_restart_only = any(restart and value is None for _, value, restart in group)
        restart = any(item[2] for item in group)
        value = next(iter(values)) if len(values) == 1 and not has_restart_only else None
        if len(values) > 1:
            value = None
        # A restart-only marker invalidates prior state; it cannot be combined
        # with a same-time reading because the ordering is ambiguous.
        if has_restart_only:
            value = None
        by_time.append((at_ms, value, restart))

    spans = []
    cursor = start_ms
    current_value = None
    expires_at = None

    # Resolve the state that is in force at the beginning of the interval.
    index = 0
    while index < len(by_time) and by_time[index][0] <= start_ms:
        at_ms, value, restart = by_time[index]
        if restart:
            current_value = None
            expires_at = None
        if value is not None:
            current_value = value
            expires_at = at_ms + freshness_ms
        else:
            current_value = None
            expires_at = None
        index += 1

    while cursor < end_ms:
        if current_value is not None and expires_at <= cursor:
            current_value = None
            expires_at = None
        next_event = by_time[index][0] if index < len(by_time) else end_ms
        next_expiry = expires_at if current_value is not None else end_ms
        boundary = min(end_ms, next_event, next_expiry)
        if boundary <= cursor:
            # Events exactly at the cursor must be applied before advancing.
            if index < len(by_time) and by_time[index][0] == cursor:
                _, value, restart = by_time[index]
                if restart:
                    current_value = None
                    expires_at = None
                if value is None:
                    current_value = None
                    expires_at = None
                else:
                    current_value = value
                    expires_at = cursor + freshness_ms
                index += 1
                continue
            raise RuntimeError("timeline did not advance")

        state = UNKNOWN if current_value is None else (HEALTHY if current_value == 1 else UNHEALTHY)
        _append_span(spans, cursor, boundary, state)
        cursor = boundary

        if index < len(by_time) and by_time[index][0] == cursor:
            _, value, restart = by_time[index]
            if restart:
                current_value = None
                expires_at = None
            if value is None:
                current_value = None
                expires_at = None
            else:
                current_value = value
                expires_at = cursor + freshness_ms
            index += 1
        elif current_value is not None and expires_at == cursor:
            current_value = None
            expires_at = None

    durations = {HEALTHY: 0, UNHEALTHY: 0, UNKNOWN: 0}
    longest_unhealthy_ms = 0
    current_unhealthy_ms = 0
    for span in spans:
        duration = span["end_ms"] - span["start_ms"]
        durations[span["state"]] += duration
        if span["state"] == UNHEALTHY:
            current_unhealthy_ms += duration
            longest_unhealthy_ms = max(longest_unhealthy_ms, current_unhealthy_ms)
        else:
            current_unhealthy_ms = 0

    return {
        "start_ms": start_ms,
        "end_ms": end_ms,
        "durations_ms": durations,
        "longest_unhealthy_ms": longest_unhealthy_ms,
        "spans": tuple({**span} for span in spans),
    }


def _group_by_time(events):
    index = 0
    while index < len(events):
        at_ms = events[index][0]
        end = index + 1
        while end < len(events) and events[end][0] == at_ms:
            end += 1
        yield at_ms, events[index:end]
        index = end
