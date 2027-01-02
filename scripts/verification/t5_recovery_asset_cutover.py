"""Offline synthetic observer for asset references across a recovery tail.

This module checks fixture metadata and immutable bytes only. It is not a
production recovery path, asset store, upload validator, or backup selector.
"""
from dataclasses import dataclass
from hashlib import sha256


@dataclass(frozen=True)
class Asset:
    guild: str
    board: str
    asset_id: str
    data: bytes
    length: int
    digest: str
    validated: bool = True
    finalized: bool = True


@dataclass(frozen=True)
class Snapshot:
    guild: str
    board: str
    lineage: str
    revision: int
    # Reference identity -> immutable asset ID. Several references may share
    # one asset ID, so removing one reference must not release the other.
    references: tuple


@dataclass(frozen=True)
class Change:
    action: str
    reference_id: str
    asset_id: str | None = None


@dataclass(frozen=True)
class Event:
    guild: str
    board: str
    lineage: str
    revision: int
    changes: tuple


def _asset_ok(asset, scope):
    return (type(asset) is Asset and (asset.guild, asset.board) == scope
            and type(asset.asset_id) is str and bool(asset.asset_id)
            and type(asset.data) is bytes and type(asset.length) is int
            and asset.length == len(asset.data) and type(asset.digest) is str
            and sha256(asset.data).hexdigest() == asset.digest
            and asset.validated is True and asset.finalized is True)


def observe(snapshot, events, target, expected_references, catalog, prior, *,
            max_events=128, max_bytes=65536):
    """Verify references and asset bytes through ``target`` before promotion.

    ``expected_references`` is an independently declared tuple of
    (reference_id, asset_id) pairs. Events after the requested cut are outside
    this observation and do not change its staged projection. Failure always
    preserves ``prior`` as the visible value.
    """
    def result(status, visible=prior):
        return {'evidenceClass': 'fixture', 'status': status, 'visible': visible}

    if (type(snapshot) is not Snapshot or type(events) is not tuple
            or type(target) is not int or type(snapshot.revision) is not int
            or snapshot.revision < 0 or target < snapshot.revision
            or type(expected_references) is not tuple or type(catalog) is not tuple
            or type(max_events) is not int or not 0 <= max_events <= 128
            or type(max_bytes) is not int or not 0 <= max_bytes <= 65536
            or type(prior) is not dict or any(type(e) is not Event for e in events)):
        return result('invalid_input')
    scope = (snapshot.guild, snapshot.board)
    lineage_scope = (*scope, snapshot.lineage)
    if any(type(v) is not str or not v or len(v) > 128 for v in lineage_scope):
        return result('invalid_input')
    if any(type(event.revision) is not int for event in events):
        return result('invalid_event')
    in_cut = tuple(event for event in events if event.revision <= target)
    if len(in_cut) > max_events:
        return result('invalid_input')
    if any((event.guild, event.board, event.lineage) != lineage_scope for event in in_cut):
        return result('scope_mismatch')
    if (len(in_cut) != target - snapshot.revision
            or any(event.revision != snapshot.revision + i
                   for i, event in enumerate(in_cut, 1))):
        return result('invalid_tail')

    def pairs_ok(pairs):
        return (type(pairs) is tuple and all(
            type(pair) is tuple and len(pair) == 2
            and all(type(part) is str and bool(part) and len(part) <= 128 for part in pair)
            for pair in pairs) and len({pair[0] for pair in pairs}) == len(pairs))

    if not pairs_ok(snapshot.references) or not pairs_ok(expected_references):
        return result('invalid_references')
    if any(type(event.changes) is not tuple for event in in_cut):
        return result('invalid_event')
    if any(type(change) is not Change for event in in_cut for change in event.changes):
        return result('invalid_event')

    scoped_catalog = {}
    total_bytes = 0
    for asset in catalog:
        if type(asset) is not Asset:
            return result('invalid_asset')
        key = (asset.guild, asset.board, asset.asset_id)
        if key in scoped_catalog:
            return result('invalid_asset')
        if type(asset.data) is bytes:
            total_bytes += len(asset.data)
        scoped_catalog[key] = asset
    if total_bytes > max_bytes:
        return result('invalid_input')

    staged = dict(snapshot.references)

    def require_assets(refs):
        for asset_id in refs.values():
            asset = scoped_catalog.get((*scope, asset_id))
            if asset is None:
                return 'missing_asset'
            if not _asset_ok(asset, scope):
                return 'invalid_asset'
        return None

    failure = require_assets(staged)
    if failure:
        return result(failure)
    for event in in_cut:
        for change in event.changes:
            if (type(change.reference_id) is not str or not change.reference_id
                    or len(change.reference_id) > 128):
                return result('invalid_event')
            if change.action == 'add':
                if change.reference_id in staged or type(change.asset_id) is not str:
                    return result('invalid_event')
                staged[change.reference_id] = change.asset_id
            elif change.action == 'replace':
                if change.reference_id not in staged or type(change.asset_id) is not str:
                    return result('invalid_event')
                staged[change.reference_id] = change.asset_id
            elif change.action == 'remove':
                if change.reference_id not in staged or change.asset_id is not None:
                    return result('invalid_event')
                del staged[change.reference_id]
            else:
                return result('invalid_event')
        failure = require_assets(staged)
        if failure:
            return result(failure)

    if tuple(sorted(staged.items())) != tuple(sorted(expected_references)):
        return result('reference_mismatch')
    failure = require_assets(staged)
    if failure:
        return result(failure)
    return result('promoted', tuple(sorted(staged.items())))
