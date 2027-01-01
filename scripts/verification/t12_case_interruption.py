"""Offline diagnostics for interrupted attempts in one T12 candidate run."""

from collections.abc import Mapping

from scripts.verification import t12_receipt_codec as codec
from scripts.verification.t12_case_accounting import MAX_OBSERVATIONS, account_cases

MAX_EVENTS = MAX_OBSERVATIONS * 2
START_FIELDS = {"candidateSha", "runId", "eventId", "attemptId", "row", "environment", "gate", "case", "type"}
FINISH_FIELDS = START_FIELDS | {"outcome"}
KEY_FIELDS = ("row", "environment", "gate", "case")


def _case_key(record):
    return tuple(record[field] for field in KEY_FIELDS)


def analyze_case_interruption(report, journal, *, candidate_sha, run_id):
    """Summarize one bounded synthetic event journal against an audited matrix.

    Event records have a closed shape. Starts and finishes share a run-local
    attempt ID; finishes carry the actual ``pass`` or ``fail`` result. Exact
    event redelivery is ignored. This function is a diagnostic and grants no
    acceptance credit.
    """
    codec.hex_value(candidate_sha, 40)
    codec.token(run_id)
    if not isinstance(journal, list) or len(journal) > MAX_EVENTS:
        raise ValueError("invalid or oversized event journal")

    # The accounting helper validates the complete matrix shape and supplies
    # the authoritative set of case keys, including repeated labels per row.
    base = account_cases(report, [], candidate_sha=candidate_sha, run_id=run_id)
    expected = {
        (item["row"], item["environment"], item["gate"], item["case"])
        for item in base["pending"]
    }

    event_by_id = {}
    conflicted_ids = set()
    conflicted_case_keys = set()
    duplicate_deliveries = []
    stale_run_events = []
    cross_case_conflicts = []
    for record in journal:
        if not isinstance(record, Mapping):
            raise ValueError("invalid event record")
        event_type = record.get("type")
        fields = START_FIELDS if event_type == "start" else FINISH_FIELDS if event_type == "finish" else None
        if fields is None or set(record) != fields:
            raise ValueError("invalid event fields")
        codec.hex_value(record["candidateSha"], 40)
        codec.token(record["runId"])
        codec.token(record["eventId"])
        codec.token(record["attemptId"])
        if record["candidateSha"] != candidate_sha:
            raise ValueError("candidate mismatch")
        key = _case_key(record)
        if not all(isinstance(value, str) and value for value in key):
            raise ValueError("invalid event case identity")
        if key not in expected:
            raise ValueError("unknown case or cross-environment substitution")
        if event_type == "finish" and record["outcome"] not in {"pass", "fail"}:
            raise ValueError("invalid terminal outcome")
        if record["runId"] != run_id:
            stale_run_events.append({"eventId": record["eventId"], "runId": record["runId"],
                                     "attemptId": record["attemptId"], "type": event_type, **dict(zip(KEY_FIELDS, key))})
            continue

        event_id = record["eventId"]
        frozen = tuple(sorted(record.items()))
        if event_id in event_by_id:
            if event_by_id[event_id] == frozen:
                duplicate_deliveries.append(event_id)
            else:
                conflicted_ids.add(event_id)
                prior = dict(event_by_id[event_id])
                conflicted_case_keys.add(_case_key(prior))
                conflicted_case_keys.add(key)
            continue
        event_by_id[event_id] = frozen

    attempts = {}
    event_order = []
    for event_id, frozen in event_by_id.items():
        if event_id in conflicted_ids:
            continue
        event = dict(frozen)
        attempt_id = event["attemptId"]
        if attempt_id not in attempts:
            attempts[attempt_id] = {"key": _case_key(event), "start": None, "finishes": [], "order": len(event_order)}
            event_order.append(attempt_id)
        attempt = attempts[attempt_id]
        if attempt["key"] != _case_key(event):
            attempt["identityConflict"] = True
            conflicted_case_keys.add(_case_key(event))
            cross_case_conflicts.append({"attemptId": attempt_id,
                                         **dict(zip(KEY_FIELDS, _case_key(event)))})
            continue
        if event["type"] == "start":
            if attempt["start"] is not None:
                attempt["identityConflict"] = True
            else:
                attempt["start"] = event_id
        else:
            attempt["finishes"].append((event_id, event["outcome"]))

    interrupted, orphan, conflicts, terminal_attempts = [], [], list(cross_case_conflicts), []
    case_attempts = {}
    for attempt_id, attempt in attempts.items():
        key = attempt["key"]
        case_attempts.setdefault(key, []).append((attempt["order"], attempt_id, attempt))
        identity = {"attemptId": attempt_id, **dict(zip(KEY_FIELDS, key))}
        finishes = attempt["finishes"]
        if attempt.get("identityConflict") or len({outcome for _, outcome in finishes}) > 1:
            conflicts.append(identity)
            conflicted_case_keys.add(key)
            continue
        if attempt["start"] is None:
            for event_id, _ in finishes:
                orphan.append({**identity, "eventId": event_id})
            continue
        if not finishes:
            interrupted.append(identity)
        else:
            terminal_attempts.append({**identity, "outcome": finishes[-1][1]})

    # Conflicted event IDs and attempts are independently diagnosable. A
    # finish whose event ID was itself conflicted cannot be used as evidence.
    for event_id in sorted(conflicted_ids):
        conflicts.append({"eventId": event_id})

    incomplete_retries = []
    observations = []
    for key, group in case_attempts.items():
        group.sort(key=lambda item: item[0])
        _, latest_id, latest = group[-1]
        latest_complete = (latest["start"] is not None and bool(latest["finishes"])
                           and not latest.get("identityConflict")
                           and len({outcome for _, outcome in latest["finishes"]}) == 1)
        if len(group) > 1 and not latest_complete:
            incomplete_retries.append({"attemptId": latest_id, **dict(zip(KEY_FIELDS, key))})
        if not latest_complete or key in conflicted_case_keys:
            continue
        outcome = next(iter({result for _, result in latest["finishes"]}))
        observations.append({"candidateSha": candidate_sha, "runId": run_id,
                             **dict(zip(KEY_FIELDS, key)), "outcome": outcome})

    accounting = account_cases(report, observations, candidate_sha=candidate_sha, run_id=run_id)
    stable = lambda rows: sorted(rows, key=lambda item: tuple(str(item.get(k, "")) for k in (*KEY_FIELDS, "attemptId", "eventId")))
    return {
        "candidateSha": candidate_sha,
        "runId": run_id,
        "accounting": accounting,
        "duplicateDeliveries": sorted(duplicate_deliveries),
        "staleRunEvents": stable(stale_run_events),
        "interruptedAttempts": stable(interrupted),
        "terminalAttempts": stable(terminal_attempts),
        "orphanFinishes": stable(orphan),
        "conflictingDuplicates": stable(conflicts),
        "incompleteRetries": stable(incomplete_retries),
    }
