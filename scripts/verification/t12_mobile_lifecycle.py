"""Assess synthetic mobile lifecycle observations for GB-T12.04.01.V1.

This module accepts metadata-only fixture steps. It does not claim evidence from
Discord or physical devices and does not retain user-entered text.
"""

from collections import defaultdict
from collections.abc import Iterable, Mapping


PHASES = (
    "rotation_safe_area",
    "keyboard_open",
    "keyboard_dismiss",
    "background",
    "foreground",
    "resumed_access",
)
DEVICE_CLASSES = frozenset(("ios_physical", "android_physical", "desktop_emulation"))
SUPPORT_STATUSES = frozenset(("supported", "unsupported", "pending"))
OUTCOMES = frozenset(("passed", "failed", "interrupted"))
FIELDS = frozenset(
    ("run_id", "attempt_id", "device_class", "client_build", "support_status", "phase", "outcome")
)
_MAX_ID_LENGTH = 96


def _valid_id(value: object) -> bool:
    return (
        type(value) is str
        and 1 <= len(value) <= _MAX_ID_LENGTH
        and all(char.isascii() and (char.isalnum() or char in "._:-") for char in value)
    )


def _validate_step(step: object) -> dict[str, str]:
    if not isinstance(step, Mapping) or set(step) != FIELDS:
        raise ValueError("invalid_observation_fields")
    data = dict(step)
    if any(type(value) is not str for value in data.values()):
        raise ValueError("invalid_observation_value")
    for field in ("run_id", "attempt_id", "client_build"):
        if not _valid_id(data[field]):
            raise ValueError("invalid_" + field)
    if data["device_class"] not in DEVICE_CLASSES:
        raise ValueError("invalid_device_class")
    if data["support_status"] not in SUPPORT_STATUSES:
        raise ValueError("invalid_support_status")
    if data["phase"] not in PHASES:
        raise ValueError("invalid_phase")
    if data["outcome"] not in OUTCOMES:
        raise ValueError("invalid_outcome")
    return data


def assess_sequences(observations: Iterable[Mapping[str, str]]) -> list[dict]:
    """Return deterministic per-attempt phase coverage for synthetic steps.

    Attempts are keyed by run and attempt IDs, then checked for a single stable
    device class, build, and declared support status. Missing phases stay
    ``absent``; explicit failed and interrupted steps keep their own outcomes.
    """
    attempts: dict[tuple[str, str], list[dict[str, str]]] = defaultdict(list)
    for raw_step in observations:
        step = _validate_step(raw_step)
        attempts[step["run_id"], step["attempt_id"]].append(step)

    reports = []
    for (run_id, attempt_id), steps in sorted(attempts.items()):
        bindings = {
            field: sorted({step[field] for step in steps})
            for field in ("device_class", "client_build", "support_status")
        }
        phases = {}
        for phase in PHASES:
            matches = [step["outcome"] for step in steps if step["phase"] == phase]
            phases[phase] = (
                matches[0] if len(matches) == 1 else "absent" if not matches else "duplicate"
            )
        conflicts = [field for field, values in bindings.items() if len(values) != 1]
        device_class = bindings["device_class"][0] if len(bindings["device_class"]) == 1 else None
        if device_class == "desktop_emulation":
            classification = "not_physical_device"
        elif conflicts:
            classification = "binding_conflict"
        else:
            classification = "synthetic_physical_row"
        reports.append(
            {
                "run_id": run_id,
                "attempt_id": attempt_id,
                "device_class": device_class,
                "client_builds": bindings["client_build"],
                "support_statuses": bindings["support_status"],
                "binding_conflicts": conflicts,
                "classification": classification,
                "phases": phases,
                "gaps_by_phase": [phase for phase in PHASES if phases[phase] == "absent"],
                "failed_phases": [phase for phase in PHASES if phases[phase] == "failed"],
                "interrupted_phases": [phase for phase in PHASES if phases[phase] == "interrupted"],
                "duplicate_phases": [phase for phase in PHASES if phases[phase] == "duplicate"],
                "evidence_class": "fixture",
                "real_client_evidence": "not_proven",
            }
        )
    return reports
