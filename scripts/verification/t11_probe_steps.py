"""Account for component steps in one synthetic scheduled probe minute.

This offline diagnostic never initiates a probe and accepts no tenant details.
"""

from collections.abc import Mapping

MINUTE_MS = 60_000
MAX_ATTEMPTS = 128
STAGES = ("https", "wss", "open", "write", "read")
OUTCOMES = frozenset(("success", "failed"))


def _minute(value):
    return type(value) is int and value >= 0 and value % MINUTE_MS == 0


def _attempt(attempt, scheduled_minute):
    if not isinstance(attempt, Mapping) or set(attempt) != {"id", "minute", "steps"}:
        raise ValueError("invalid attempt")
    identity = attempt["id"]
    minute = attempt["minute"]
    steps = attempt["steps"]
    if type(identity) is not str or not identity or len(identity) > 128:
        raise ValueError("invalid attempt identity")
    if not _minute(minute) or not isinstance(steps, Mapping):
        raise ValueError("invalid attempt minute or steps")
    if len(steps) > len(STAGES) or any(name not in STAGES for name in steps):
        raise ValueError("invalid step name")

    mismatch = minute != scheduled_minute
    rows = []
    previous_at = None
    validated_previous_at = None
    reversed_stage = None
    blocked = mismatch
    first_issue = "mismatched_attempt" if mismatch else None
    for name in STAGES:
        observed = steps.get(name)
        if observed is not None:
            if not isinstance(observed, Mapping) or set(observed) != {"outcome", "at"}:
                raise ValueError("invalid step observation")
            outcome, at = observed["outcome"], observed["at"]
            if (type(outcome) is not str or outcome not in OUTCOMES or type(at) is not int
                    or not minute <= at < minute + MINUTE_MS):
                raise ValueError("invalid step outcome or timestamp")
            if validated_previous_at is not None and at < validated_previous_at:
                reversed_stage = reversed_stage or name
            else:
                validated_previous_at = at
        if blocked:
            rows.append({"stage": name, "status": "skipped", "duration_ms": None})
            continue
        if name == reversed_stage:
            rows.append({"stage": name, "status": "failed", "duration_ms": None})
            blocked = True
            first_issue = first_issue or name
            continue
        if observed is None:
            rows.append({"stage": name, "status": "unobserved", "duration_ms": None})
            blocked = True
            first_issue = first_issue or name
            continue
        duration = None if previous_at is None else at - previous_at
        rows.append({"stage": name, "status": outcome, "duration_ms": duration})
        previous_at = at
        if outcome == "failed":
            blocked = True
            first_issue = first_issue or name

    has_failure = any(row["status"] == "failed" for row in rows)
    status = "mismatched" if mismatch else ("failed" if has_failure else ("incomplete" if first_issue else "success"))
    return {
        "attempt": identity,
        "minute": minute,
        "status": status,
        "first_issue": first_issue,
        "stages": tuple(rows),
    }


def evaluate_t11_probe_steps_v1(minute, attempts, *, maintenance=False):
    """Summarize synthetic HTTPS/WSS/open/write/read milestones for one minute.

    `attempts` is a bounded list or tuple of `{id, minute, steps}` mappings.
    Each supplied step is `{outcome: "success"|"failed", at: epoch_ms}`.
    An attempt's identity and minute bind its evidence; milestones are never
    joined across attempts. Scheduled maintenance minutes remain in the result.
    """
    if not _minute(minute) or type(maintenance) is not bool:
        raise ValueError("invalid scheduled minute")
    if not isinstance(attempts, (list, tuple)) or len(attempts) > MAX_ATTEMPTS:
        raise ValueError("invalid attempts")
    identities = set()
    evaluated = []
    for attempt in attempts:
        row = _attempt(attempt, minute)
        if row["attempt"] in identities:
            raise ValueError("duplicate attempt identity")
        identities.add(row["attempt"])
        evaluated.append(row)

    complete = any(row["status"] == "success" for row in evaluated)
    first_issue = next((row["first_issue"] for row in evaluated if row["first_issue"]), None)
    if not evaluated:
        first_issue = STAGES[0]
    matching_failure = any(row["status"] == "failed" for row in evaluated)
    return {
        "scope": "synthetic",
        "minute": minute,
        "maintenance": maintenance,
        "status": "success" if complete else ("failed" if matching_failure else "incomplete"),
        "first_issue": None if complete else first_issue,
        "attempts": tuple(evaluated),
    }
