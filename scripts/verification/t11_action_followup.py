"""Compare two bounded, synthetic corrective-action review snapshots.

The evaluator returns only stable diagnostic codes, opaque action references,
and the existing mandatory/optional work class. It performs no I/O.
"""

from datetime import datetime
import re


_MAX_ACTIONS = 256
_MAX_TEXT = 96
_REF = re.compile(r"[A-Za-z0-9_-]{1,96}\Z")
_LABEL = re.compile(r"[A-Za-z0-9 _.-]{1,96}\Z")
_CODES = (
    "missing_owner",
    "overdue_open",
    "duplicate_work",
    "disappeared_unresolved",
    "reopened",
    "reassigned",
    "criterion_changed_evidence_invalidated",
    "closure_without_verified_evidence",
)


def _utc(value):
    if not isinstance(value, str) or len(value) > 32 or not value.endswith("Z"):
        return None
    try:
        parsed = datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed


def _token(value, *, optional=False):
    if value is None and optional:
        return True
    return isinstance(value, str) and len(value) <= _MAX_TEXT and bool(_REF.fullmatch(value))


def _label(value, *, optional=False):
    if value is None and optional:
        return True
    return isinstance(value, str) and bool(_LABEL.fullmatch(value))


def _parse(snapshot):
    if not isinstance(snapshot, dict) or set(snapshot) != {"incident_ref", "review_at", "actions"}:
        return None
    incident = snapshot["incident_ref"]
    reviewed = _utc(snapshot["review_at"])
    actions = snapshot["actions"]
    if not _token(incident) or reviewed is None or not isinstance(actions, list):
        return None
    if len(actions) > _MAX_ACTIONS:
        return "limit"
    parsed = {}
    required = {
        "ref", "label", "owner", "due_at", "status", "mandatory_release_blocker",
        "criterion", "evidence_ref", "evidence_verified", "evidence_criterion",
    }
    for action in actions:
        if not isinstance(action, dict) or set(action) != required:
            return None
        ref, label, owner = action["ref"], action["label"], action["owner"]
        due, status, mandatory = action["due_at"], action["status"], action["mandatory_release_blocker"]
        criterion = action["criterion"]
        evidence, verified, evidence_criterion = (
            action["evidence_ref"], action["evidence_verified"], action["evidence_criterion"]
        )
        due_at = _utc(due)
        if (not _token(ref) or ref in parsed or not _label(label) or not _token(owner, optional=True)
                or due_at is None or status not in ("open", "closed") or type(mandatory) is not bool
                or not _label(criterion) or not _token(evidence, optional=True)
                or type(verified) is not bool or not _label(evidence_criterion, optional=True)):
            return None
        parsed[ref] = {
            "label": label.casefold(), "owner": owner, "due": due_at, "status": status,
            "mandatory": mandatory, "criterion": criterion, "evidence": evidence,
            "verified": verified, "evidence_criterion": evidence_criterion,
        }
    return incident, reviewed, parsed


def evaluate_followup(previous, current):
    """Return bounded diagnostics for consecutive snapshots of one incident.

    A due time equal to the current review time is overdue. Invalid records
    produce one names-only diagnostic and never echo supplied values.
    """
    old = _parse(previous)
    new = _parse(current)
    if old == "limit" or new == "limit":
        return [{"code": "input_limit_exceeded"}]
    if old is None or new is None:
        return [{"code": "invalid_snapshot"}]
    old_incident, old_time, old_actions = old
    incident, reviewed, actions = new
    if old_incident != incident or reviewed <= old_time:
        return [{"code": "different_incident" if old_incident != incident else "invalid_snapshot"}]

    result = []

    def add(code, ref, action):
        item = {"code": code, "action_ref": ref}
        if action is not None:
            item["work_class"] = (
                "mandatory_release_blocker" if action["mandatory"] else "optional_maintenance"
            )
        result.append(item)

    for ref in sorted(actions):
        action = actions[ref]
        old_action = old_actions.get(ref)
        if action["status"] == "open":
            if action["owner"] is None:
                add("missing_owner", ref, action)
            if action["due"] <= reviewed:
                add("overdue_open", ref, action)
        if old_action is not None:
            if old_action["status"] == "closed" and action["status"] == "open":
                add("reopened", ref, action)
            if old_action["owner"] != action["owner"]:
                add("reassigned", ref, action)
            if (old_action["criterion"] != action["criterion"] and old_action["evidence"] is not None
                    and old_action["verified"]):
                add("criterion_changed_evidence_invalidated", ref, action)
            if action["status"] == "closed" and (
                    not action["verified"] or action["evidence"] is None
                    or action["evidence_criterion"] != action["criterion"]):
                add("closure_without_verified_evidence", ref, action)

    labels = {}
    for ref in sorted(actions):
        action = actions[ref]
        key = action["label"]
        if key in labels:
            add("duplicate_work", ref, action)
        else:
            labels[key] = ref

    for ref in sorted(old_actions.keys() - actions.keys()):
        if old_actions[ref]["status"] == "open":
            add("disappeared_unresolved", ref, old_actions[ref])
    order = {code: index for index, code in enumerate(_CODES)}
    result.sort(key=lambda entry: (entry.get("action_ref", ""), order[entry["code"]]))
    return result[: _MAX_ACTIONS * len(_CODES)]
