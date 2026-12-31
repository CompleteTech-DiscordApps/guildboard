"""Account for synthetic backup attempts against caller-supplied job slots.

Times are integer UTC epoch seconds. Each expected slot has ``slot_id``,
``schedule_id`` and ``due_at``. Attempts carry those identities plus a unique
``attempt_id``, integer ``generation``, ``started_at``, ``state`` (``running``,
``failed``, ``interrupted`` or ``completed``), optional ``completed_at`` and
optional ``verified_at`` / ``recovery_point``. A completion is usable only
when both completion and verification happened by the review instant.
"""

from collections import Counter


class ScheduleInputError(ValueError):
    """The supplied offline schedule or attempt records are inconsistent."""


_STATES = {"running", "failed", "interrupted", "completed"}


def _integer(value, field):
    if type(value) is not int or value < 0:
        raise ScheduleInputError(f"invalid {field}")
    return value


def _text(value, field):
    if not isinstance(value, str) or not value:
        raise ScheduleInputError(f"invalid {field}")
    return value


def evaluate_backup_schedule(expected_slots, attempts, review_instants):
    """Return per-instant slot status, missed runs and latest verified point.

    Slot and schedule identity must match exactly. Attempts are never joined by
    array position. Multiple attempts for one slot are retained as retries;
    repeated generations are explicitly marked ambiguous and cannot establish
    a recovery point. Inputs are not mutated.
    """
    if not isinstance(expected_slots, (list, tuple)) or not isinstance(attempts, (list, tuple)) or not isinstance(review_instants, (list, tuple)):
        raise ScheduleInputError("expected sequences")
    slots = []
    slot_keys = set()
    for raw in expected_slots:
        if not isinstance(raw, dict):
            raise ScheduleInputError("invalid expected slot")
        item = {
            "slot_id": _text(raw.get("slot_id"), "slot_id"),
            "schedule_id": _text(raw.get("schedule_id"), "schedule_id"),
            "due_at": _integer(raw.get("due_at"), "due_at"),
        }
        key = (item["schedule_id"], item["slot_id"])
        if key in slot_keys:
            raise ScheduleInputError("duplicate expected slot")
        slot_keys.add(key)
        slots.append(item)

    parsed = []
    attempt_ids = set()
    for raw in attempts:
        if not isinstance(raw, dict):
            raise ScheduleInputError("invalid attempt")
        item = {
            "slot_id": _text(raw.get("slot_id"), "slot_id"),
            "schedule_id": _text(raw.get("schedule_id"), "schedule_id"),
            "generation": _integer(raw.get("generation"), "generation"),
            "attempt_id": _text(raw.get("attempt_id"), "attempt_id"),
            "started_at": _integer(raw.get("started_at"), "started_at"),
            "state": raw.get("state"),
            "completed_at": raw.get("completed_at"),
            "verified_at": raw.get("verified_at"),
            "recovery_point": raw.get("recovery_point"),
        }
        if not isinstance(item["state"], str) or item["state"] not in _STATES or item["attempt_id"] in attempt_ids:
            raise ScheduleInputError("invalid state or duplicate attempt")
        if (item["schedule_id"], item["slot_id"]) not in slot_keys:
            raise ScheduleInputError("attempt has no expected slot")
        attempt_ids.add(item["attempt_id"])
        for field in ("completed_at", "verified_at"):
            if item[field] is not None:
                item[field] = _integer(item[field], field)
        if item["state"] == "completed":
            if item["completed_at"] is None or item["completed_at"] < item["started_at"]:
                raise ScheduleInputError("completed attempt needs a valid completion time")
        elif item["completed_at"] is not None:
            raise ScheduleInputError("only completed attempts have a completion time")
        if item["verified_at"] is not None and (item["state"] != "completed" or item["verified_at"] < item["completed_at"]):
            raise ScheduleInputError("verification must follow completion")
        if item["verified_at"] is not None and not isinstance(item["recovery_point"], str):
            raise ScheduleInputError("verified attempt needs a recovery point")
        parsed.append(item)

    grouped = { (s["schedule_id"], s["slot_id"]): [] for s in slots }
    for item in parsed:
        grouped[(item["schedule_id"], item["slot_id"])].append(item)
    results = []
    for instant in review_instants:
        instant = _integer(instant, "review instant")
        slot_results = []
        eligible_points = []
        missed = []
        for slot in slots:
            key = (slot["schedule_id"], slot["slot_id"])
            observed = []
            visible = [a for a in grouped[key] if a["started_at"] <= instant]
            generation_counts = Counter(a["generation"] for a in visible)
            for attempt in sorted(visible, key=lambda a: (a["started_at"], a["generation"], a["attempt_id"])):
                duplicate = generation_counts[attempt["generation"]] > 1
                labels = []
                if attempt["started_at"] > slot["due_at"]:
                    labels.append("late_start")
                if attempt["state"] == "running":
                    labels.append("still_running")
                elif attempt["state"] == "interrupted":
                    labels.append("interrupted_awaiting_revalidation")
                elif attempt["state"] == "failed":
                    labels.append("failed")
                elif attempt["state"] == "completed":
                    if attempt["completed_at"] > instant:
                        labels.append("still_running")
                    elif attempt["verified_at"] is None or attempt["verified_at"] > instant:
                        labels.append("awaiting_verification")
                    else:
                        labels.append("verified_completion")
                        if not duplicate:
                            eligible_points.append((attempt["verified_at"], attempt["completed_at"], attempt["generation"], attempt["recovery_point"], slot["slot_id"], attempt["attempt_id"]))
                if duplicate:
                    labels.append("duplicate_generation")
                observed.append({"attempt_id": attempt["attempt_id"], "generation": attempt["generation"], "labels": labels})
            if slot["due_at"] <= instant and not observed:
                missed.append(slot["slot_id"])
            slot_results.append({"slot_id": slot["slot_id"], "schedule_id": slot["schedule_id"], "due_at": slot["due_at"], "attempts": observed, "retry_count": max(0, len(observed) - 1)})
        latest = max(eligible_points) if eligible_points else None
        results.append({
            "review_at": instant,
            "slots": slot_results,
            "missed_slots": missed,
            "consecutive_missed": max_consecutive(missed, slots),
            "last_verified_recovery_point": None if latest is None else {
                "slot_id": latest[4], "attempt_id": latest[5], "generation": latest[2],
                "completed_at": latest[1], "verified_at": latest[0], "recovery_point": latest[3],
            },
        })
    return results


def max_consecutive(missed_slot_ids, expected_slots):
    """Count the longest missed run in the caller's supplied slot order."""
    missed = set(missed_slot_ids)
    best = current = 0
    for slot in expected_slots:
        if slot["slot_id"] in missed:
            current += 1
            best = max(best, current)
        else:
            current = 0
    return best
