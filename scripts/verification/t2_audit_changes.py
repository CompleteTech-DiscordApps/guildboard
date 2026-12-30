#!/usr/bin/env python3
"""Compare committed moderation transitions with observed audit events.

This is a local fixture verifier. It does not verify audit chains, retention,
or database writes. Input data is never included in the report.
"""

import json
import re
import sys
from datetime import datetime

MAX_BYTES = 262144
MAX_ITEMS = 4096
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z")
COUNTER = re.compile(r"(?:0|[1-9][0-9]*)\Z")
ACTORS = {"user", "system"}
ACTIONS = {
    "grant": {"scope": {"board"}, "generation": True},
    "revoke": {"scope": {"board"}, "generation": True},
    "lock": {"scope": {"board"}, "generation": True},
    "unlock": {"scope": {"board"}, "generation": True},
    "restriction": {"scope": {"guild", "board"}, "generation": True},
    "role-mapping": {"scope": {"guild"}, "generation": True},
}
REASONS = {
    "accepted": {"completed"},
    "denied": {"forbidden", "stale-authority"},
    "failed": {"dependency-unavailable"},
}
EVENT_FIELDS = {
    "version", "eventId", "occurredAt", "actorKind", "actorRef", "scope",
    "action", "outcome", "reason", "correlationId", "policyGeneration",
}
CHANGE_FIELDS = EVENT_FIELDS | {"durable"}


class Invalid(Exception):
    pass


def require(condition, category):
    if not condition:
        raise Invalid(category)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "invalid_input")
        result[key] = value
    return result


def is_uuid(value):
    return isinstance(value, str) and UUID.fullmatch(value) is not None


def valid_time(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value):
        return False
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S.%fZ").strftime("%Y-%m-%dT%H:%M:%S.%f")[:23] + "Z" == value
    except ValueError:
        return False


def valid_scope(scope):
    if not isinstance(scope, dict) or scope.get("kind") not in {"guild", "board"}:
        return False
    fields = {"kind", "guildRef"} | ({"boardRef"} if scope["kind"] == "board" else set())
    return set(scope) == fields and is_uuid(scope.get("guildRef")) and (
        scope["kind"] != "board" or is_uuid(scope.get("boardRef"))
    )


def validate_record(record, durable=None):
    fields = CHANGE_FIELDS if durable is not None else EVENT_FIELDS
    require(isinstance(record, dict) and fields - {"policyGeneration"} <= set(record) <= fields,
            "invalid_input")
    require(record["version"] == 1 and type(record["version"]) is int, "invalid_input")
    require(is_uuid(record["eventId"]) and is_uuid(record["actorRef"])
            and is_uuid(record["correlationId"]), "invalid_input")
    require(valid_time(record["occurredAt"]), "invalid_input")
    require(record["actorKind"] in ACTORS, "invalid_input")
    require(valid_scope(record["scope"]), "invalid_input")
    action = record["action"]
    require(action in ACTIONS and record["scope"]["kind"] in ACTIONS[action]["scope"], "invalid_input")
    outcome = record["outcome"]
    require(outcome in REASONS and record["reason"] in REASONS[outcome], "invalid_input")
    has_generation = "policyGeneration" in record
    require((has_generation and isinstance(record["policyGeneration"], str)
             and COUNTER.fullmatch(record["policyGeneration"]) is not None)
            or (not has_generation and outcome != "accepted"), "invalid_input")
    if durable is not None:
        require(type(record["durable"]) is bool, "invalid_input")


def mismatch_fields(expected, observed):
    fields = ("actorKind", "actorRef", "scope", "policyGeneration", "action", "outcome", "reason")
    return [field for field in fields if expected.get(field) != observed.get(field)]


def verify(data):
    require(isinstance(data, dict) and set(data) == {"windowComplete", "changes", "observed"}, "invalid_input")
    require(type(data["windowComplete"]) is bool, "invalid_input")
    changes, observed = data["changes"], data["observed"]
    require(isinstance(changes, list) and isinstance(observed, list)
            and len(changes) <= MAX_ITEMS and len(observed) <= MAX_ITEMS, "invalid_input")
    for item in changes:
        validate_record(item, durable=True)
    for item in observed:
        validate_record(item)

    change_by_ref, observed_by_ref = {}, {}
    categories = {name: [] for name in (
        "missing", "duplicate_attribution", "actor_mismatch", "scope_mismatch",
        "generation_mismatch", "action_mismatch", "outcome_mismatch", "reason_mismatch",
        "rolled_back_success", "unexpected_success", "permitted_denial",
    )}
    for index, item in enumerate(changes, 1):
        ref = f"change-{index:04d}"
        change_by_ref.setdefault(item["correlationId"], []).append((ref, item))
    for index, item in enumerate(observed, 1):
        ref = f"event-{index:04d}"
        observed_by_ref.setdefault(item["correlationId"], []).append((ref, item))

    for correlation, entries in change_by_ref.items():
        if len(entries) > 1:
            categories["duplicate_attribution"].extend(ref for ref, _ in entries)
        matches = observed_by_ref.get(correlation, [])
        if len(matches) > 1:
            categories["duplicate_attribution"].extend(ref for ref, _ in matches[1:])
        if not matches:
            for ref, change in entries:
                if change["outcome"] == "accepted" and change["durable"] and data["windowComplete"]:
                    categories["missing"].append(ref)
            continue
        ref, change = entries[0]
        event_ref, event = matches[0]
        mismatches = mismatch_fields(change, event)
        for field, category in (("actorKind", "actor_mismatch"), ("actorRef", "actor_mismatch"),
                                ("scope", "scope_mismatch"), ("policyGeneration", "generation_mismatch"),
                                ("action", "action_mismatch"), ("outcome", "outcome_mismatch"),
                                ("reason", "reason_mismatch")):
            if field in mismatches:
                categories[category].append(ref)
        if event["outcome"] == "accepted" and not change["durable"]:
            categories["rolled_back_success"].append(event_ref)
        elif event["outcome"] in {"denied", "failed"} and change["outcome"] in {"denied", "failed"}:
            categories["permitted_denial"].append(event_ref)
    for correlation, entries in observed_by_ref.items():
        if correlation not in change_by_ref:
            for event_ref, event in entries:
                if event["outcome"] == "accepted":
                    categories["unexpected_success"].append(event_ref)
                elif event["outcome"] in {"denied", "failed"}:
                    categories["permitted_denial"].append(event_ref)

    return {
        "status": "incomplete" if not data["windowComplete"] else (
            "mismatch" if any(categories[key] for key in categories if key != "permitted_denial") else "matched"
        ),
        "window_complete": data["windowComplete"],
        "counts": {key: len(value) for key, value in categories.items()},
        "references": {key: value for key, value in categories.items() if value},
    }


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, "invalid_input")
        data = json.loads(raw, object_pairs_hook=unique_object)
        result = verify(data)
        print(json.dumps(result, sort_keys=True, separators=(",", ":")))
        return 0 if result["status"] == "matched" else 1
    except (Invalid, ValueError, TypeError, KeyError, RecursionError):
        print('{"status":"invalid_input"}')
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
