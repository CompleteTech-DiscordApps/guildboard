"""Offline structural preflight for synthetic T11 alert rule configurations.

The preflight checks shape and internal consistency only. Reference strings do
not prove approval, and this module does not evaluate observations or alerts.
"""

from collections.abc import Mapping
import math
from typing import Any


_REQUIRED = (
    "enabled",
    "source_ref",
    "workload_ref",
    "source_cohort_ref",
    "workload_cohort_ref",
    "source_approval_ref",
    "workload_approval_ref",
    "unit",
    "comparison",
    "threshold",
    "window_seconds",
    "min_samples",
    "freshness_seconds",
    "recovery",
    "routing_ref",
)
_COMPARISONS = {"gt", "gte", "lt", "lte"}
_RECOVERY_DIRECTIONS = {
    "gt": {"lt", "lte"},
    "gte": {"lt", "lte"},
    "lt": {"gt", "gte"},
    "lte": {"gt", "gte"},
}


def _nonempty_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _number(value: Any) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _positive_integer(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def preflight(rule: Any) -> dict[str, Any]:
    """Classify a rule as disabled, incomplete, contradictory, or complete.

    Diagnostics contain configuration field names only. A complete result means
    only that the supplied synthetic configuration is structurally coherent.
    """
    if not isinstance(rule, Mapping):
        return {"state": "incomplete", "diagnostics": ["rule"]}

    if "enabled" not in rule:
        return {"state": "incomplete", "diagnostics": ["enabled"]}
    if type(rule["enabled"]) is bool and not rule["enabled"]:
        return {"state": "disabled", "diagnostics": []}
    if type(rule["enabled"]) is not bool:
        return {"state": "contradictory", "diagnostics": ["enabled"]}

    missing = sorted(set(_REQUIRED) - rule.keys())
    if missing:
        return {"state": "incomplete", "diagnostics": missing}

    invalid: set[str] = set()
    for name in (
        "source_ref", "workload_ref", "source_approval_ref",
        "source_cohort_ref", "workload_cohort_ref", "workload_approval_ref",
        "unit", "routing_ref",
    ):
        if not _nonempty_text(rule[name]):
            invalid.add(name)

    comparison = rule["comparison"]
    if not isinstance(comparison, str) or comparison not in _COMPARISONS:
        invalid.add("comparison")
    if not _number(rule["threshold"]):
        invalid.add("threshold")
    for name in ("window_seconds", "min_samples", "freshness_seconds"):
        if not _positive_integer(rule[name]):
            invalid.add(name)
    if (_positive_integer(rule["window_seconds"])
            and _positive_integer(rule["freshness_seconds"])
            and rule["freshness_seconds"] < rule["window_seconds"]):
        invalid.add("freshness_seconds")
    if (isinstance(rule["source_cohort_ref"], str)
            and isinstance(rule["workload_cohort_ref"], str)
            and rule["source_cohort_ref"] != rule["workload_cohort_ref"]):
        invalid.update(("source_cohort_ref", "workload_cohort_ref"))

    recovery = rule["recovery"]
    if not isinstance(recovery, Mapping):
        invalid.add("recovery")
    else:
        recovery_required = {"comparison", "threshold", "window_seconds", "min_samples"}
        missing_recovery = recovery_required - recovery.keys()
        if missing_recovery:
            return {"state": "incomplete", "diagnostics": sorted([
                *invalid, *(f"recovery.{name}" for name in missing_recovery)
            ])}
        recovery_comparison = recovery["comparison"]
        if (not isinstance(recovery_comparison, str)
                or recovery_comparison not in _COMPARISONS):
            invalid.add("recovery.comparison")
        if not _number(recovery["threshold"]):
            invalid.add("recovery.threshold")
        for name in ("window_seconds", "min_samples"):
            if not _positive_integer(recovery[name]):
                invalid.add(f"recovery.{name}")
        if (isinstance(comparison, str) and comparison in _RECOVERY_DIRECTIONS
                and isinstance(recovery_comparison, str)
                and recovery_comparison not in _RECOVERY_DIRECTIONS[comparison]):
            invalid.update(("comparison", "recovery.comparison"))
        if (_number(rule["threshold"]) and _number(recovery["threshold"])
                and isinstance(comparison, str) and comparison in {"gt", "gte"}
                and recovery["threshold"] >= rule["threshold"]):
            invalid.update(("threshold", "recovery.threshold"))
        if (_number(rule["threshold"]) and _number(recovery["threshold"])
                and isinstance(comparison, str) and comparison in {"lt", "lte"}
                and recovery["threshold"] <= rule["threshold"]):
            invalid.update(("threshold", "recovery.threshold"))
        if (_positive_integer(recovery["window_seconds"])
                and _positive_integer(rule["freshness_seconds"])
                and recovery["window_seconds"] > rule["freshness_seconds"]):
            invalid.update(("freshness_seconds", "recovery.window_seconds"))

    if invalid:
        return {"state": "contradictory", "diagnostics": sorted(invalid)}
    return {"state": "complete", "diagnostics": []}


def guard_effects(rule: Any, *, alert_open: bool, integrity_escalation: bool) -> dict[str, Any]:
    """Model preflight gating without evaluating, clearing, or routing alerts."""
    result = preflight(rule)
    return {
        "preflight": result,
        "candidate_verdict": None,
        "alert_open": alert_open,
        "integrity_escalation": integrity_escalation,
    }
