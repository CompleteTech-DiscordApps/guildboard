"""Read-only synthetic assessment of T5 §2 migration compatibility evidence.

Usage: python3 -I scripts/verification/t10_binary_coexistence.py < inventory.json
"""

import json
import sys

PHASES = {"planned", "expanded", "backfilled", "verified", "activated", "contracted"}
ACTIVATION_PHASES = {"verified", "activated", "contracted"}
EXPANSION_PHASES = {"expanded", "backfilled"}


def _versions(value):
    if not isinstance(value, list) or any(type(item) is not int or item < 1 for item in value):
        raise ValueError("invalid version capability")
    return set(value)


def _valid_bool(record, name):
    return type(record.get(name)) is bool


def _result():
    return {
        "additive_compatible": False,
        "activation_allowed": False,
        "contraction_allowed": False,
        "activation_blockers": [],
        "contraction_blockers": [],
        "activation_reasons": [],
        "contraction_reasons": [],
    }


def assess(record):
    """Assess a synthetic inventory; never changes the supplied record or system state.

    Each binary independently declares the schema versions its reader and writer
    paths can handle. Each process observation binds that binary to a current
    invocation identity. Durable fences must name that exact identity.
    """
    result = _result()
    if not isinstance(record, dict):
        result["activation_reasons"].append("inventory is missing or malformed")
        result["contraction_reasons"].append("inventory is missing or malformed")
        return result

    source = record.get("source_version")
    target = record.get("target_version")
    phase = record.get("phase")
    binaries = record.get("binaries")
    observations = record.get("observations")
    fences = record.get("durable_fences")
    route = record.get("repair_route")
    valid = (type(source) is int and source > 0 and type(target) is int and target > source
             and isinstance(phase, str) and phase in PHASES and isinstance(binaries, dict)
             and isinstance(observations, list) and isinstance(fences, list)
             and all(isinstance(item, str) and item for item in fences)
             and (route is None or isinstance(route, str))
             and _valid_bool(record, "observations_complete")
             and _valid_bool(record, "fence_evidence_verified")
             and _valid_bool(record, "after_restart")
             and _valid_bool(record, "observed_after_restart")
             and _valid_bool(record, "fence_evidence_verified_after_restart")
             and _valid_bool(record, "repair_verified_after_restart")
             and _valid_bool(record, "repair_verified"))
    if not valid:
        result["activation_reasons"].append("inventory or process observations are missing or malformed")
        result["contraction_reasons"].append("inventory or process observations are missing or malformed")
        return result

    parsed = {}
    try:
        for binary_id, capability in binaries.items():
            if not isinstance(binary_id, str) or not binary_id or not isinstance(capability, dict):
                raise ValueError("invalid binary capability record")
            parsed[binary_id] = (_versions(capability.get("readers")),
                                 _versions(capability.get("writers")))
        processes = []
        seen_processes = set()
        for item in observations:
            if not isinstance(item, dict):
                raise ValueError("invalid process observation")
            process_id, identity, binary_id, state = (item.get("process_id"), item.get("identity"),
                                                       item.get("binary_id"), item.get("state"))
            if (not isinstance(process_id, str) or not process_id or process_id in seen_processes
                    or not isinstance(identity, str) or not identity
                    or not isinstance(binary_id, str) or binary_id not in parsed
                    or not isinstance(state, str) or state not in {"serving", "fenced", "stopped"}):
                raise ValueError("invalid process observation")
            seen_processes.add(process_id)
            processes.append((process_id, identity, state, *parsed[binary_id]))
    except (TypeError, ValueError):
        result["activation_reasons"].append("binary capabilities or process observations are malformed")
        result["contraction_reasons"].append("binary capabilities or process observations are malformed")
        return result

    common_failures = []
    if not record["observations_complete"] or not processes:
        common_failures.append("complete serving-process observations are absent")
    if record["after_restart"] and not record["observed_after_restart"]:
        common_failures.append("process and prerequisite observations were not refreshed after restart")
    if record["after_restart"] and not record["fence_evidence_verified_after_restart"]:
        common_failures.append("durable fence evidence was not reverified after restart")
    if record["after_restart"] and not record["repair_verified_after_restart"]:
        common_failures.append("repair or isolated-restore route was not reverified after restart")
    if common_failures:
        result["activation_reasons"].extend(common_failures)
        result["contraction_reasons"].extend(common_failures)

    serving = [item for item in processes if item[2] == "serving"]
    if phase not in ACTIVATION_PHASES:
        result["activation_reasons"].append("migration phase has not reached verified")
    activation_blockers = []
    for process_id, _identity, _state, readers, writers in serving:
        if target not in readers or (writers and target not in writers):
            activation_blockers.append(process_id)
    result["activation_blockers"] = sorted(activation_blockers)
    if activation_blockers:
        result["activation_reasons"].append(
            "serving processes lack target reader or writer capability: " + ", ".join(sorted(activation_blockers))
        )
    result["activation_allowed"] = not common_failures and phase in ACTIVATION_PHASES and not activation_blockers

    old_reader_writer_ok = all(source in readers and (not writers or source in writers)
                               for _pid, _identity, _state, readers, writers in serving)
    result["additive_compatible"] = (not common_failures and phase in EXPANSION_PHASES
                                     and old_reader_writer_ok)
    if phase not in EXPANSION_PHASES:
        pass
    elif not result["additive_compatible"]:
        result["activation_reasons"].append(
            "mixed serving binaries do not all preserve source-version reader and writer invariants"
        )

    contraction_blockers = []
    durable_fences = set(fences)
    for process_id, identity, state, readers, writers in processes:
        if source in readers or source in writers:
            if state != "fenced" or identity not in durable_fences:
                contraction_blockers.append(process_id)
                result["contraction_reasons"].append(
                    f"{process_id} can access the removed representation and identity {identity} lacks a durable fence"
                )
    result["contraction_blockers"] = sorted(set(contraction_blockers))
    if phase != "activated":
        result["contraction_reasons"].append("contraction requires the activated phase")
    if not record["fence_evidence_verified"]:
        result["contraction_reasons"].append("durable fencing evidence is not verified")
    if route not in {"forward_repair", "isolated_restore"} or not record["repair_verified"]:
        result["contraction_reasons"].append(
            "verified compatible forward-repair or isolated-restore route is required"
        )
    result["contraction_allowed"] = (
        not common_failures and phase == "activated" and not result["contraction_blockers"]
        and record["fence_evidence_verified"]
        and route in {"forward_repair", "isolated_restore"}
        and record["repair_verified"]
    )
    return result


def main():
    """Read bounded JSON from stdin and emit only a synthetic decision record."""
    try:
        raw = sys.stdin.buffer.read(1_048_577)
        if len(raw) > 1_048_576:
            raise ValueError("inventory exceeds 1 MiB")
        inventory = json.loads(raw)
        outcome = assess(inventory)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        outcome = _result()
        outcome["activation_reasons"].append("inventory JSON is invalid or exceeds 1 MiB")
        outcome["contraction_reasons"].append("inventory JSON is invalid or exceeds 1 MiB")
    json.dump(outcome, sys.stdout, sort_keys=True)
    sys.stdout.write("\n")
    return 0 if outcome["activation_allowed"] and outcome["contraction_allowed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
