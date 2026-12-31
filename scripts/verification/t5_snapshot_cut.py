"""Deterministically inspect synthetic snapshot capture observations.

This fixture validates capture-side evidence only. It does not implement database
locking, snapshot publication, replay, compaction, or production storage behavior.
"""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Scope:
    guild_id: str
    board_id: str
    lineage_id: str


@dataclass(frozen=True, slots=True)
class AssetRef:
    asset_id: str
    version: int
    digest: str


@dataclass(frozen=True, slots=True)
class DocumentObservation:
    scope: Scope
    revision: int
    version: int
    canonical_bytes: bytes
    referenced_asset_ids: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class LineageObservation:
    scope: Scope
    revision: int
    version: int


@dataclass(frozen=True, slots=True)
class AssetSetObservation:
    scope: Scope
    revision: int
    version: int
    assets: tuple[AssetRef, ...]


@dataclass(frozen=True, slots=True)
class PinObservation:
    scope: Scope
    revision: int
    version: int
    assets: tuple[AssetRef, ...]
    protected_from: int
    protected_until: int | None = None


@dataclass(frozen=True, slots=True)
class CaptureObservation:
    document: DocumentObservation
    lineage: LineageObservation
    assets: AssetSetObservation
    pin: PinObservation | None
    read_started_at: int
    read_ended_at: int
    terminal_at: int
    outcome: str


@dataclass(frozen=True, slots=True)
class CaptureVerdict:
    valid: bool
    problems: tuple[str, ...]


def _is_int(value: object) -> bool:
    return type(value) is int


def _valid_scope(scope: object) -> bool:
    return (
        type(scope) is Scope
        and all(type(part) is str and bool(part)
                for part in (scope.guild_id, scope.board_id, scope.lineage_id))
    )


def _valid_cut(scope: object, revision: object) -> bool:
    return _valid_scope(scope) and _is_int(revision) and revision >= 0


def _valid_asset_ref(ref: object) -> bool:
    return (
        type(ref) is AssetRef
        and type(ref.asset_id) is str and bool(ref.asset_id)
        and _is_int(ref.version) and ref.version > 0
        and type(ref.digest) is str and bool(ref.digest)
    )


def _valid_asset_tuple(assets: object) -> bool:
    return (
        type(assets) is tuple
        and all(_valid_asset_ref(asset) for asset in assets)
        and len({asset.asset_id for asset in assets}) == len(assets)
    )


def _valid_component_version(version: object) -> bool:
    return _is_int(version) and version > 0


def inspect_capture(observation: object) -> CaptureVerdict:
    """Return deterministic reasons a synthetic capture does not describe one cut."""
    problems: list[str] = []
    if type(observation) is not CaptureObservation:
        return CaptureVerdict(False, ("invalid_capture",))

    doc = observation.document
    lineage = observation.lineage
    assets = observation.assets
    pin = observation.pin

    if type(doc) is not DocumentObservation or not _valid_cut(doc.scope, doc.revision):
        problems.append("invalid_document")
    elif (not _valid_component_version(doc.version)
          or type(doc.canonical_bytes) is not bytes
          or type(doc.referenced_asset_ids) is not tuple
          or any(type(asset_id) is not str or not asset_id
                 for asset_id in doc.referenced_asset_ids)
          or len(set(doc.referenced_asset_ids)) != len(doc.referenced_asset_ids)):
        problems.append("invalid_document")

    if type(lineage) is not LineageObservation or not _valid_cut(
            lineage.scope, lineage.revision):
        problems.append("invalid_lineage")
    elif not _valid_component_version(lineage.version):
        problems.append("invalid_lineage")

    if type(assets) is not AssetSetObservation or not _valid_cut(
            assets.scope, assets.revision):
        problems.append("invalid_assets")
    elif not _valid_component_version(assets.version) or not _valid_asset_tuple(assets.assets):
        problems.append("invalid_assets")

    if pin is None:
        problems.append("missing_pin")
    elif type(pin) is not PinObservation or not _valid_cut(pin.scope, pin.revision):
        problems.append("invalid_pin")
    elif (not _valid_component_version(pin.version)
          or not _valid_asset_tuple(pin.assets)
          or not _is_int(pin.protected_from)
          or (pin.protected_until is not None
              and not _is_int(pin.protected_until))):
        problems.append("invalid_pin")

    if type(doc) is DocumentObservation and _valid_cut(doc.scope, doc.revision):
        expected = (doc.scope, doc.revision)
        if type(lineage) is LineageObservation and _valid_cut(lineage.scope, lineage.revision):
            if (lineage.scope, lineage.revision) != expected:
                problems.append("lineage_cut_mismatch")
        if type(assets) is AssetSetObservation and _valid_cut(assets.scope, assets.revision):
            if (assets.scope, assets.revision) != expected:
                problems.append("asset_cut_mismatch")
        if type(pin) is PinObservation and _valid_cut(pin.scope, pin.revision):
            if (pin.scope, pin.revision) != expected:
                problems.append("pin_cut_mismatch")

    if (type(doc) is DocumentObservation and type(assets) is AssetSetObservation
            and _valid_asset_tuple(assets.assets)
            and type(doc.referenced_asset_ids) is tuple
            and all(type(asset_id) is str for asset_id in doc.referenced_asset_ids)):
        observed_ids = tuple(asset.asset_id for asset in assets.assets)
        if set(observed_ids) != set(doc.referenced_asset_ids):
            problems.append("asset_manifest_mismatch")

    if (type(assets) is AssetSetObservation and type(pin) is PinObservation
            and _valid_asset_tuple(assets.assets) and _valid_asset_tuple(pin.assets)):
        if set(assets.assets) != set(pin.assets):
            problems.append("pin_asset_mismatch")

    times = (observation.read_started_at, observation.read_ended_at,
             observation.terminal_at)
    if not all(_is_int(value) for value in times):
        problems.append("invalid_capture_times")
    else:
        start, end, terminal = times
        if start > end or end > terminal:
            problems.append("invalid_capture_times")
        if observation.outcome not in ("published", "abandoned"):
            problems.append("invalid_outcome")
        if type(pin) is PinObservation and _is_int(pin.protected_from):
            if pin.protected_from >= end:
                problems.append("pin_started_too_late")
            if pin.protected_until is not None and _is_int(pin.protected_until):
                if pin.protected_until < terminal:
                    problems.append("pin_ended_before_terminal")

    # Keep the externally visible order stable and report each defect once.
    ordered = tuple(dict.fromkeys(problems))
    return CaptureVerdict(not ordered, ordered)
