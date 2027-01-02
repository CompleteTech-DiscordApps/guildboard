"""Assess synthetic backup-copy survival across declared location failures.

This module evaluates supplied labels and evidence only. It does not inspect
storage, validate backup bytes, choose retention, or prove operational recovery.
"""

from collections.abc import Mapping


class InventoryError(ValueError):
    """The supplied synthetic inventory or scenario is malformed."""


def _text(value, field):
    if not isinstance(value, str) or not value:
        raise InventoryError(f"{field} must be a nonempty string")
    return value


def _boolean(value, field):
    if type(value) is not bool:
        raise InventoryError(f"{field} must be a boolean")
    return value


def _artifact_key(artifact):
    if not isinstance(artifact, Mapping):
        raise InventoryError("artifact entries must be objects")
    return (
        _text(artifact.get("class"), "artifact class"),
        _text(artifact.get("version"), "artifact version"),
    )


def _validate_inventory(inventory):
    if not isinstance(inventory, Mapping):
        raise InventoryError("inventory must be an object")
    generations = inventory.get("generations")
    if not isinstance(generations, list) or not generations:
        raise InventoryError("inventory needs at least one generation")

    seen_ids = set()
    normalized = []
    for generation in generations:
        if not isinstance(generation, Mapping):
            raise InventoryError("generation entries must be objects")
        generation_id = _text(generation.get("generation_id"), "generation id")
        lineage_id = _text(generation.get("lineage_id"), "lineage id")
        if generation_id in seen_ids:
            raise InventoryError("generation ids must be unique")
        seen_ids.add(generation_id)
        verified = _boolean(generation.get("verified"), "generation verified")
        required = generation.get("required_artifacts")
        copies = generation.get("copies")
        if not isinstance(required, list) or not required:
            raise InventoryError("each generation needs required artifacts")
        if not isinstance(copies, list):
            raise InventoryError("generation copies must be a list")
        requirements = [_artifact_key(item) for item in required]
        if len(requirements) != len(set(requirements)):
            raise InventoryError("required artifact class/version pairs must be unique")

        normalized_copies = []
        for copy in copies:
            if not isinstance(copy, Mapping):
                raise InventoryError("copy entries must be objects")
            key = _artifact_key(copy)
            if key not in requirements:
                raise InventoryError("copy does not match a required artifact")
            locations = copy.get("locations")
            if not isinstance(locations, list) or any(
                not isinstance(location, str) or not location for location in locations
            ):
                raise InventoryError("copy locations must be nonempty labels")
            if len(locations) != len(set(locations)):
                raise InventoryError("copy locations must be unique")
            location_complete = _boolean(
                copy.get("location_evidence_complete"), "location evidence complete"
            )
            if location_complete and not locations:
                raise InventoryError("complete location evidence needs a location")
            content_verified = _boolean(
                copy.get("content_verified"), "copy content verified"
            )
            normalized_copies.append(
                (key, tuple(locations), location_complete, content_verified)
            )
        normalized.append(
            (generation_id, lineage_id, verified, tuple(requirements), normalized_copies)
        )
    return normalized


def _availability(key, copies, failed_locations):
    """Return available, unknown, or missing for one required artifact pair."""
    uncertain = False
    for copy_key, locations, location_complete, content_verified in copies:
        if copy_key != key:
            continue
        known_survivor = any(location not in failed_locations for location in locations)
        known_destroyed = bool(locations) and all(
            location in failed_locations for location in locations
        )
        if known_survivor and content_verified:
            return "available"
        if known_destroyed and location_complete:
            continue
        if not known_destroyed or not location_complete or not content_verified:
            uncertain = True
    return "unknown" if uncertain else "missing"


def assess_failure_domains(inventory, scenarios):
    """Assess whether each failure leaves one complete verified generation.

    A scenario is ``{"scenario_id": str, "failed_locations": [str, ...]}``.
    Each output contains aggregate status (survives/lost/unknown), a whole
    surviving generation when proven, and missing/unknown artifact classes.
    Generation IDs, lineage IDs, and artifact versions remain distinct.
    """
    generations = _validate_inventory(inventory)
    if not isinstance(scenarios, list):
        raise InventoryError("scenarios must be a list")
    seen_scenarios = set()
    results = []
    for scenario in scenarios:
        if not isinstance(scenario, Mapping):
            raise InventoryError("scenario entries must be objects")
        scenario_id = _text(scenario.get("scenario_id"), "scenario id")
        if scenario_id in seen_scenarios:
            raise InventoryError("scenario ids must be unique")
        seen_scenarios.add(scenario_id)
        failed = scenario.get("failed_locations")
        if not isinstance(failed, list) or any(
            not isinstance(location, str) or not location for location in failed
        ):
            raise InventoryError("failed locations must be nonempty labels")
        if len(failed) != len(set(failed)):
            raise InventoryError("failed locations must be unique")
        failed_set = set(failed)

        candidate_unknown = False
        missing_classes = set()
        unknown_classes = set()
        survivor = None
        for generation_id, lineage_id, verified, required, copies in generations:
            if not verified:
                candidate_unknown = True
                continue
            states = [
                (key, _availability(key, copies, failed_set)) for key in required
            ]
            if all(state == "available" for _, state in states):
                survivor = (generation_id, lineage_id)
                missing_classes.clear()
                unknown_classes.clear()
                break
            has_missing = any(state == "missing" for _, state in states)
            has_unknown = any(state == "unknown" for _, state in states)
            if has_unknown:
                unknown_classes.update(
                    artifact_class
                    for (artifact_class, _), state in states
                    if state == "unknown"
                )
            if has_unknown and not has_missing:
                candidate_unknown = True
            missing_classes.update(
                artifact_class
                for (artifact_class, _), state in states
                if state == "missing"
            )

        if survivor:
            status = "survives"
        elif candidate_unknown:
            status = "unknown"
        else:
            status = "lost"
        results.append(
            {
                "scenario_id": scenario_id,
                "status": status,
                "surviving_generation_id": survivor[0] if survivor else None,
                "surviving_lineage_id": survivor[1] if survivor else None,
                "missing_artifact_classes": sorted(missing_classes),
                "unknown_artifact_classes": sorted(unknown_classes),
            }
        )
    return results
