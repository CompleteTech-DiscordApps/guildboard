"""Compare synthetic probe milestones with supplied database health observations.

This offline diagnostic measures coincidence only. It runs no probes, contacts
no database and makes no attribution of cause.
"""

from bisect import bisect_right
from operator import itemgetter

if __package__:
    from . import t11_database_health as health, t11_probe_steps as probes
    from .t11_histogram_bounds import MAX_SAFE_INTEGER
else:  # Direct imports with scripts/verification on the module path.
    import t11_database_health as health
    import t11_probe_steps as probes
    from t11_histogram_bounds import MAX_SAFE_INTEGER


# A reporting interval can start and end partway through different minutes.
MAX_MINUTES = health.MAX_INTERVAL_MS // probes.MINUTE_MS + 1
MAX_TOTAL_ATTEMPTS = 100_000
_STATES = (health.HEALTHY, health.UNHEALTHY, health.UNKNOWN)
_EXCLUSIONS = ("missing", "skipped", "reversed", "mismatched", "outside_window", "unaligned")
_SPAN_END = itemgetter("end_ms")


def _valid_ms(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _check_attempt_records(attempts):
    """Limit nested records before the evaluator reads them and we reuse their times."""
    for attempt in attempts:
        if type(attempt) is not dict or len(attempt) != 3 or not _valid_ms(attempt.get("minute")):
            raise ValueError("invalid attempt record")
        steps = attempt.get("steps")
        if type(steps) is not dict or len(steps) > len(probes.STAGES):
            raise ValueError("invalid step records")
        for step in steps.values():
            if step is not None and (
                    type(step) is not dict or len(step) != 2 or not _valid_ms(step.get("at"))):
                raise ValueError("invalid milestone record")


def _check_minutes(minutes):
    """Bound the whole batch before evaluating any of its minutes."""
    if type(minutes) not in (list, tuple) or len(minutes) > MAX_MINUTES:
        raise ValueError("invalid minute batch")
    seen = set()
    total = 0
    for row in minutes:
        if type(row) is not dict or row.keys() not in (
                {"minute", "attempts"}, {"minute", "attempts", "maintenance"}):
            raise ValueError("invalid minute fields")
        minute, attempts = row["minute"], row["attempts"]
        if not _valid_ms(minute) or minute in seen:
            raise ValueError("invalid or duplicate minute")
        seen.add(minute)
        if type(attempts) not in (list, tuple) or len(attempts) > probes.MAX_ATTEMPTS:
            raise ValueError("invalid attempts")
        total += len(attempts)
        if total > MAX_TOTAL_ATTEMPTS:
            raise ValueError("too many attempts")


def _bucket(stage, attempt, steps, spans, clock_aligned):
    """Only eligible stages may use a timestamp from the original attempt."""
    if attempt["status"] == "mismatched":
        return "mismatched"
    if stage["status"] == "unobserved":
        return "missing"
    if stage["status"] == "skipped":
        return "skipped"
    name = stage["stage"]
    # The first stage has no predecessor. For a later evaluated failure,
    # the probe evaluator withholds duration only when time ran backwards.
    if name != probes.STAGES[0] and stage["duration_ms"] is None:
        return "reversed"
    if clock_aligned is not True:
        return "unaligned"

    at = steps[name]["at"]
    # Find the first span ending strictly after the milestone. At a shared
    # boundary this selects the new state, including a loss of observation.
    index = bisect_right(spans, at, key=_SPAN_END)
    if index == len(spans) or at < spans[index]["start_ms"]:
        return "outside_window"
    return spans[index]["state"]


def evaluate_t11_probe_database_overlap_v1(
        start_ms, end_ms, readings, freshness_ms, minutes, *, clock_aligned):
    """Count success and explicit failure by stage and health at the milestone.

    The first four arguments use evaluate_t11_database_health_v1's contract.
    Supply a list or tuple of distinct scheduled minutes, each a dictionary
    with minute, attempts and optional maintenance as in evaluate_t11_probe_steps_v1.
    Use plain dictionaries and nonnegative safe integer timestamps throughout.
    MAX_MINUTES and MAX_TOTAL_ATTEMPTS bound the batch in addition to the
    source limits. Invalid input raises ValueError.

    Only clock_aligned=True confirms shared epoch milliseconds. False or None
    leaves otherwise eligible steps unaligned. Each stage of each attempt
    contributes once to by_stage or excluded. A timestamp in [start_ms, end_ms)
    matches even if the database state there is unobserved. The interval
    limits the comparison only. Minute verdicts and anonymous attempt summaries
    retain input order, including maintenance, retries and zero-match attempts.
    """
    if clock_aligned is not None and type(clock_aligned) is not bool:
        raise ValueError("invalid clock alignment")
    if not _valid_ms(end_ms):
        raise ValueError("invalid reporting end")
    _check_minutes(minutes)
    if (type(readings) not in (list, tuple) or len(readings) > health.MAX_READINGS
            or any(type(r) is not dict or len(r) != 3 for r in readings)):
        raise ValueError("invalid health records")
    spans = health.evaluate_t11_database_health_v1(start_ms, end_ms, readings, freshness_ms)["spans"]
    by_stage = {
        name: {state: {"success": 0, "failed": 0} for state in _STATES}
        for name in probes.STAGES
    }
    excluded = {name: dict.fromkeys(_EXCLUSIONS, 0) for name in probes.STAGES}
    summaries = []
    without_match = 0
    for row in minutes:
        attempts = row["attempts"]
        _check_attempt_records(attempts)
        verdict = probes.evaluate_t11_probe_steps_v1(
            row["minute"], attempts, maintenance=row.get("maintenance", False)
        )
        summaries_for_minute = []
        for raw, attempt in zip(attempts, verdict["attempts"], strict=True):
            matched = 0
            for stage in attempt["stages"]:
                name = stage["stage"]
                bucket = _bucket(stage, attempt, raw["steps"], spans, clock_aligned)
                if bucket in _STATES:
                    by_stage[name][bucket][stage["status"]] += 1
                    matched += 1
                else:
                    excluded[name][bucket] += 1
            if not matched:
                without_match += 1
            summaries_for_minute.append({
                "status": attempt["status"],
                "first_issue": attempt["first_issue"],
                "matched_steps": matched,
            })
        summaries.append({
            "minute": verdict["minute"],
            "maintenance": verdict["maintenance"],
            "status": verdict["status"],
            "first_issue": verdict["first_issue"],
            "attempts": tuple(summaries_for_minute),
        })
    return {
        "scope": "synthetic",
        "minutes": tuple(summaries),
        "attempts_without_match": without_match,
        "by_stage": by_stage,
        "excluded": excluded,
    }
