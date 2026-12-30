"""Pure, bounded evidence checks for one synthetic T9 deletion job.

This module observes an inventory and claimed dispositions. It never performs
storage operations or changes job state.
"""

from __future__ import annotations

from typing import Any


CATEGORIES = (
    "database_projection",
    "asset",
    "export",
    "cached_copy",
    "backup_copy",
)
LIVE_CATEGORIES = frozenset(CATEGORIES[:-1])
OUTCOMES = frozenset(("removed", "isolated", "present"))
EXCEPTION_DISPOSITIONS = frozenset(("approved_isolation", "approved_exception"))
MAX_ENTRIES = 4096


def _record(value: Any, keys: frozenset[str]) -> bool:
    return isinstance(value, dict) and set(value) == keys and all(
        isinstance(key, str) for key in value
    )


def _opaque_ref(value: Any) -> bool:
    if not isinstance(value, str) or len(value) != 36:
        return False
    parts = value.split("-")
    return (
        len(parts) == 5
        and tuple(map(len, parts)) == (8, 4, 4, 4, 12)
        and all(all(char in "0123456789abcdef" for char in part) for part in parts)
    )


def _empty_counts() -> dict[str, int]:
    return {category: 0 for category in CATEGORIES}


def _invalid() -> dict[str, Any]:
    return {
        "valid": False,
        "code": "invalid_evidence",
        "live_complete_ready": False,
        "complete_ready": False,
        "outstanding": _empty_counts(),
    }


def verify_copy_inventory(
    inventory: Any,
    dispositions: Any,
    exceptions: Any,
) -> dict[str, Any]:
    """Compare a captured target inventory with observed, scoped evidence.

    Inputs are closed records. `phase` is read-only job state (`fenced`,
    `propagating` or `live_complete`); `interrupted` prevents live completion until retry has
    cleared the failure. Exceptions are explicit approved determinations and
    carry no time or retention fields.
    """
    inventory_keys = frozenset((
        "job_id", "guild_ref", "subject_ref", "phase", "interrupted", "entries"
    ))
    if not _record(inventory, inventory_keys):
        return _invalid()
    if not all(_opaque_ref(inventory[key]) for key in ("job_id", "guild_ref", "subject_ref")):
        return _invalid()
    if inventory["phase"] not in ("fenced", "propagating", "live_complete"):
        return _invalid()
    if type(inventory["interrupted"]) is not bool:
        return _invalid()
    entries = inventory["entries"]
    if not isinstance(entries, list) or len(entries) > MAX_ENTRIES:
        return _invalid()

    entry_keys = frozenset(("job_id", "ref", "guild_ref", "subject_ref", "category"))
    by_ref: dict[str, str] = {}
    for entry in entries:
        if not _record(entry, entry_keys):
            return _invalid()
        if not all(_opaque_ref(entry[key]) for key in ("job_id", "ref", "guild_ref", "subject_ref")):
            return _invalid()
        if (
            entry["job_id"] != inventory["job_id"]
            or entry["guild_ref"] != inventory["guild_ref"]
            or entry["subject_ref"] != inventory["subject_ref"]
            or entry["category"] not in CATEGORIES
            or entry["ref"] in by_ref
        ):
            return _invalid()
        by_ref[entry["ref"]] = entry["category"]

    if not isinstance(dispositions, list) or len(dispositions) > MAX_ENTRIES:
        return _invalid()
    disposition_keys = frozenset(("job_id", "ref", "guild_ref", "subject_ref", "outcome"))
    observed: dict[str, str] = {}
    for claim in dispositions:
        if not _record(claim, disposition_keys):
            return _invalid()
        if not all(_opaque_ref(claim[key]) for key in ("job_id", "ref", "guild_ref", "subject_ref")):
            return _invalid()
        if (
            claim["job_id"] != inventory["job_id"]
            or claim["guild_ref"] != inventory["guild_ref"]
            or claim["subject_ref"] != inventory["subject_ref"]
            or claim["ref"] not in by_ref
            or not isinstance(claim["outcome"], str)
            or claim["outcome"] not in OUTCOMES
            or claim["ref"] in observed
        ):
            return _invalid()
        observed[claim["ref"]] = claim["outcome"]

    if not isinstance(exceptions, list) or len(exceptions) > MAX_ENTRIES:
        return _invalid()
    exception_keys = frozenset(("job_id", "ref", "guild_ref", "subject_ref", "disposition"))
    approved: dict[str, str] = {}
    for exception in exceptions:
        if not _record(exception, exception_keys):
            return _invalid()
        if not all(_opaque_ref(exception[key]) for key in ("job_id", "ref", "guild_ref", "subject_ref")):
            return _invalid()
        if (
            exception["job_id"] != inventory["job_id"]
            or exception["guild_ref"] != inventory["guild_ref"]
            or exception["subject_ref"] != inventory["subject_ref"]
            or exception["ref"] not in by_ref
            or not isinstance(exception["disposition"], str)
            or exception["disposition"] not in EXCEPTION_DISPOSITIONS
            or exception["ref"] in approved
        ):
            return _invalid()
        approved[exception["ref"]] = exception["disposition"]

    outstanding = _empty_counts()
    live_ready = not inventory["interrupted"] and inventory["phase"] != "fenced"
    all_ready = live_ready
    for ref, category in by_ref.items():
        outcome = observed.get(ref)
        exception = approved.get(ref)
        live_resolved = category not in LIVE_CATEGORIES or outcome == "removed" or (
            outcome == "isolated" and exception == "approved_isolation"
        )
        final_resolved = outcome == "removed" or exception == "approved_exception"
        if category in LIVE_CATEGORIES and not live_resolved:
            live_ready = False
        if not final_resolved:
            outstanding[category] += 1
        if not final_resolved:
            all_ready = False

    return {
        "valid": True,
        "code": "ok",
        "live_complete_ready": live_ready,
        "complete_ready": all_ready and inventory["phase"] == "live_complete",
        "outstanding": outstanding,
    }
