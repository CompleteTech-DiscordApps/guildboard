"""Check a synthetic long board copy against one approved source cut.

The fixture supplies independent, chronological observations. A read describes
the selected asset bytes even if the live board now refers to something else.
This observer makes no storage, locking, authorization or publication decisions.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from scripts.verification.t5_board_copy import AssetObservation, BoardInventory, observe_copy


@dataclass(frozen=True)
class SourceCut:
    guild_id: str
    board_id: str
    lineage_id: str
    revision: int


@dataclass(frozen=True)
class AssetRead:
    """One selected object, with identity and length observed from its bytes."""

    cut: SourceCut
    asset_id: str
    version: int
    byte_length: int
    validated_identity: str
    available: bool = True


@dataclass(frozen=True)
class Observation:
    """Public inventories and visibility of any part of the new copy at one point."""

    live_cut: SourceCut
    live_source: BoardInventory
    live_name: str
    destination: BoardInventory
    sentinel: BoardInventory
    copy_visible: bool


@dataclass(frozen=True)
class ReadBatch:
    assets: tuple[AssetRead, ...]
    observed: Observation


@dataclass(frozen=True)
class FinalVerification:
    """Independent recheck of the pinned inventory and all assets after staging."""

    cut: SourceCut
    pinned_source: BoardInventory
    assets: tuple[AssetRead, ...]
    verified: bool
    observed: Observation


@dataclass(frozen=True)
class CopyVerdict:
    completed: bool
    no_side_effects: bool
    live_cut_changed: bool
    live_content_changed: bool
    live_renamed: bool
    reasons: tuple[str, ...]


def _token(value):
    return type(value) is str and bool(value)


def _valid_cut(cut):
    return (isinstance(cut, SourceCut)
            and all(_token(v) for v in (cut.guild_id, cut.board_id, cut.lineage_id))
            and type(cut.revision) is int and cut.revision >= 0)


def _valid_inventory(board):
    return (isinstance(board, BoardInventory)
            and _token(board.guild_id) and _token(board.board_id)
            and isinstance(board.references, tuple) and all(map(_token, board.references))
            and isinstance(board.assets, Mapping)
            and all(_token(key) and isinstance(asset, AssetObservation)
                    and _token(asset.validated_identity) and type(asset.validated) is bool
                    and (asset.physical_object_id is None or _token(asset.physical_object_id))
                    for key, asset in board.assets.items()))


def _valid_observation(point):
    return (isinstance(point, Observation) and _valid_cut(point.live_cut)
            and _token(point.live_name)
            and all(map(_valid_inventory, (point.live_source, point.destination, point.sentinel))))


def _valid_batch(batch):
    return (isinstance(batch, ReadBatch) and isinstance(batch.assets, tuple)
            and _valid_observation(batch.observed))


def _valid_verification(check):
    return (isinstance(check, FinalVerification) and _valid_inventory(check.pinned_source)
            and isinstance(check.assets, tuple) and _valid_observation(check.observed))


def _logical_content(board: BoardInventory):
    assets = {key: (asset.validated_identity, asset.validated)
              for key, asset in board.assets.items()}
    return board.state, board.references, assets


def _asset_index(
    reads: Iterable[AssetRead], approved: SourceCut, reasons: set[str],
    *, duplicate_reason: str | None = None,
) -> dict[str, AssetRead]:
    """Keep one row per asset without letting a later read mask a bad one."""
    index = {}
    for read in reads:
        if not isinstance(read, AssetRead) or not _token(read.asset_id):
            reasons.add("asset_mismatch")
            continue
        if not _valid_cut(read.cut) or read.cut != approved:
            reasons.add("cut_mismatch")
        if read.available is not True:
            reasons.add("asset_unavailable")
        if (type(read.version) is not int or read.version <= 0
                or type(read.byte_length) is not int or read.byte_length <= 0
                or not _token(read.validated_identity)):
            reasons.add("asset_mismatch")
        if duplicate_reason and read.asset_id in index:
            reasons.add(duplicate_reason)
        if index.setdefault(read.asset_id, read) != read:
            reasons.add("asset_mismatch")
    return index


def _compare_assets(actual, expected, coverage_reason, reasons):
    if actual.keys() != expected.keys():
        reasons.add(coverage_reason)
    if any(read != expected[key] for key, read in actual.items() if key in expected):
        reasons.add("asset_mismatch")


def observe_copy_source_cut(
    *,
    approved: SourceCut,
    manifest: tuple[AssetRead, ...],
    captured: Observation,
    batches: tuple[ReadBatch, ...],
    verification: FinalVerification | None,
    final: Observation,
    reference_mapping: Mapping[str, str],
) -> CopyVerdict:
    """Compare capture, ordered batches, final verification and terminal view.

    The manifest has one row per distinct logical asset. Repeated reads must
    all agree. The board observer checks ordered uses, including repetitions.
    An interrupted attempt supplies its last public view. Missing verification
    always rules out completion, including for a board without assets.
    No side effects means unchanged observed inventories and no exposure of
    the new copy. Changes to the live head are reported separately.
    """
    if (not _valid_cut(approved) or not isinstance(manifest, tuple)
            or not _valid_observation(captured) or not _valid_observation(final)
            or not isinstance(batches, tuple) or not all(map(_valid_batch, batches))
            or (verification is not None and not _valid_verification(verification))
            or not isinstance(reference_mapping, Mapping)
            or not all(_token(k) and _token(v) for k, v in reference_mapping.items())):
        return CopyVerdict(False, False, False, False, False, ("invalid_evidence",))

    reasons = set()
    source = captured.live_source
    if captured.live_cut != approved:
        reasons.add("cut_mismatch")
    expected = _asset_index(manifest, approved, reasons, duplicate_reason="manifest_mismatch")
    if (expected.keys() != set(source.references) or expected.keys() != source.assets.keys()
            or any(not asset.validated
                   or asset.validated_identity != expected[key].validated_identity
                   for key, asset in source.assets.items())):
        reasons.add("manifest_mismatch")

    reads = (asset for batch in batches for asset in batch.assets)
    staged = _asset_index(reads, approved, reasons)
    _compare_assets(staged, expected, "read_coverage", reasons)

    points = [captured, *(batch.observed for batch in batches)]
    if verification is None:
        reasons.add("verification_missing")
    else:
        points.append(verification.observed)
        if verification.verified is not True:
            reasons.add("verification_failed")
        if not _valid_cut(verification.cut) or verification.cut != approved:
            reasons.add("cut_mismatch")
        checked = _asset_index(verification.assets, approved, reasons,
                               duplicate_reason="verification_coverage")
        _compare_assets(checked, expected, "verification_coverage", reasons)

    # The source slot always describes the selected version. Without a
    # recheck we can still compare observed effects, but cannot complete.
    pinned = verification.pinned_source if verification is not None else source
    inventory = observe_copy(
        (source, captured.destination, captured.sentinel),
        (pinned, final.destination, final.sentinel),
        reference_mapping, publication_complete=final.copy_visible is True,
    )
    if final.copy_visible is not True:
        reasons.add("publication_missing")
        if not inventory.no_side_effects:
            reasons.add("inventory_mismatch")
    elif not inventory.ok:
        reasons.add("inventory_mismatch")

    exposed = any(point.copy_visible is not False or point.destination != captured.destination
                  for point in points)
    if exposed:
        reasons.add("early_visibility")
    points.append(final)
    sentinel_changed = any(point.sentinel != captured.sentinel for point in points)
    if sentinel_changed:
        reasons.add("sentinel_changed")
    scope = (approved.guild_id, approved.board_id)
    if any((point.live_cut.guild_id, point.live_cut.board_id) != scope
           or (point.live_source.guild_id, point.live_source.board_id) != scope
           for point in points):
        reasons.add("live_scope_mismatch")

    content = _logical_content(source)
    content_changed = any(_logical_content(point.live_source) != content for point in points)
    return CopyVerdict(
        completed=not reasons,
        no_side_effects=(inventory.no_side_effects and final.copy_visible is False
                         and not exposed and not sentinel_changed),
        live_cut_changed=any(point.live_cut != captured.live_cut for point in points),
        live_content_changed=content_changed,
        live_renamed=any(point.live_name != captured.live_name for point in points),
        reasons=tuple(sorted(reasons)),
    )
