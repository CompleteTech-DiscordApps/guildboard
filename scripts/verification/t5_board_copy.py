"""Observe synthetic T5 board-copy invariants without choosing storage details.

The observer compares independent inventories supplied by a fixture. It does
not perform a copy or infer production authorization, publication, or storage
behavior from these records.
"""

from collections import Counter
from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class AssetObservation:
    """Validated logical asset identity and optional physical object identity."""

    validated_identity: str
    validated: bool
    physical_object_id: str | None = None


@dataclass(frozen=True)
class BoardInventory:
    """One independently captured board inventory in a tenant scope."""

    guild_id: str
    board_id: str
    state: object
    references: tuple[str, ...]
    assets: Mapping[str, AssetObservation]


@dataclass(frozen=True)
class CopyObservation:
    ok: bool
    errors: tuple[str, ...]
    no_side_effects: bool
    logical_reference_count: int
    physical_object_count: int
    source_access_lost_after_copy: bool


def _unique_inventories(inventories: tuple[BoardInventory | None, ...]) -> bool:
    present = [item for item in inventories if item is not None]
    return len({(item.guild_id, item.board_id) for item in present}) == len(present)


def observe_copy(
    before: tuple[BoardInventory, BoardInventory, BoardInventory],
    after: tuple[BoardInventory | None, BoardInventory | None, BoardInventory | None],
    reference_mapping: Mapping[str, str],
    *,
    source_read_allowed: bool = True,
    source_access_lost_after_copy: bool = False,
    destination_write_allowed: bool = True,
    validation_available: bool = True,
    publication_complete: bool = True,
    source_removed: bool = False,
) -> CopyObservation:
    """Check an observed copy against independent source/destination/sentinel inventories.

    Inventory order is source, destination, sentinel. Reference IDs are local to
    each board, so deliberately colliding IDs in different guilds are valid.
    Physical object IDs are reported for distinction only; this observer does
    not require either deduplication or physical byte copying.
    ``source_read_allowed`` describes authorization during the copy attempt.
    ``source_access_lost_after_copy`` records a later access change and does not
    invalidate an already successful destination.
    """
    errors: list[str] = []
    if len(before) != 3 or len(after) != 3:
        return CopyObservation(False, ("three independent inventories are required",),
                               False, 0, 0, source_access_lost_after_copy)
    source_before, destination_before, sentinel_before = before
    source_after, destination_after, sentinel_after = after
    if not _unique_inventories(before) or not _unique_inventories(after):
        errors.append("inventory scopes must be unique")
    if (source_before.guild_id == destination_before.guild_id
            or source_before.guild_id == sentinel_before.guild_id
            or destination_before.guild_id == sentinel_before.guild_id):
        errors.append("source, destination, and sentinel require distinct guild scopes")
    if source_before.board_id != sentinel_before.board_id:
        errors.append("sentinel fixture must include a colliding local board ID")

    if source_removed:
        if source_after is not None:
            errors.append("source removal was requested but source inventory remains")
    elif source_after != source_before:
        errors.append("source inventory changed")
    if sentinel_after != sentinel_before:
        errors.append("sentinel inventory changed")

    denied = (not source_read_allowed
              or not destination_write_allowed or not validation_available
              or not publication_complete)
    if denied:
        if after != before:
            errors.append("refused or incomplete copy changed an inventory")
        if not source_read_allowed:
            errors.append("source read was denied")
        if not destination_write_allowed:
            errors.append("destination write was denied")
        if not validation_available:
            errors.append("asset validation was unavailable")
        if not publication_complete:
            errors.append("publication was partial")

    mapping = dict(reference_mapping)
    source_refs = set(source_before.assets)
    if set(mapping) != source_refs:
        errors.append("mapping must cover every source logical reference exactly")
    mapped_values = tuple(mapping.values())
    if len(set(mapped_values)) != len(mapped_values):
        errors.append("destination reference mapping is not one-to-one")
    if set(mapped_values) & (source_refs | set(destination_before.assets)):
        errors.append("destination references must be new logical references")

    logical_count = 0
    physical_count = 0
    if destination_after is None:
        if not denied and not errors:
            errors.append("destination inventory is missing")
    else:
        if (destination_after.guild_id, destination_after.board_id) != (
                destination_before.guild_id, destination_before.board_id):
            errors.append("destination scope changed")
        expected_refs = tuple(mapping[ref] for ref in source_before.references
                              if ref in mapping)
        if len(expected_refs) != len(source_before.references):
            errors.append("source contains a dangling or unmapped reference")
        if destination_after.references != expected_refs:
            errors.append("destination logical reference uses or order differ from source")
        if destination_after.state != source_before.state:
            errors.append("destination content differs from source")
        expected_assets = {
            mapping[ref]: asset for ref, asset in source_before.assets.items() if ref in mapping
        }
        actual_identity = {ref: (asset.validated_identity, asset.validated)
                           for ref, asset in destination_after.assets.items()}
        expected_identity = {ref: (asset.validated_identity, asset.validated)
                             for ref, asset in expected_assets.items()}
        if actual_identity != expected_identity:
            errors.append("destination asset validation identity differs from source")
        if set(destination_after.references) != set(destination_after.assets):
            errors.append("destination contains dangling or unreferenced logical assets")
        logical_count = len(destination_after.references)
        physical_count = len({asset.physical_object_id for asset in destination_after.assets.values()
                              if asset.physical_object_id is not None})
        if any(not asset.validated for asset in destination_after.assets.values()):
            errors.append("destination contains an unvalidated asset")

    if not source_removed and source_after is not None and source_after.assets:
        if set(source_before.references) != set(source_before.assets):
            errors.append("source fixture contains dangling or unreferenced assets")
    # No-effect cases are reported explicitly; all before/after inventories must
    # match, including source, destination, and the colliding sentinel.
    no_effects = after == before
    ok = not errors
    return CopyObservation(ok, tuple(errors), no_effects, logical_count, physical_count,
                           source_access_lost_after_copy)
