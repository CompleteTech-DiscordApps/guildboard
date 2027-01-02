"""Compare an independent T5 capture with a synthetic T12 page transfer.

This fixture checks observations only. It performs no storage or protocol work.
"""

from dataclasses import dataclass

from scripts.verification.t5_snapshot_cut import (
    AssetRef, AssetSetObservation, CaptureObservation, DocumentObservation,
    PinObservation, inspect_capture,
)
from scripts.verification.t12_snapshot_pages import (
    MAX_SNAPSHOT_BYTES, SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
)


@dataclass(frozen=True, slots=True)
class TransferObservation:
    """The transfer declaration and its side observations, independent of capture."""

    identity: SnapshotIdentity
    declared_length: int
    expected_digest: str
    document_version: int
    assets: tuple[AssetRef, ...]
    pages: tuple[SnapshotPage, ...]
    cancelled: bool = False


@dataclass(frozen=True, slots=True)
class Bounds:
    """Limits for one fixture attempt.

    Each collection is capped at 128 entries. The byte budget covers all page
    deliveries (including repeats) plus the tail, up to the T12 byte ceiling.
    """

    max_pages: int
    max_assets: int
    max_events: int
    max_bytes: int

    def valid(self) -> bool:
        return all(type(value) is int and low <= value <= high for value, low, high in (
            (self.max_pages, 1, 128),
            (self.max_assets, 0, 128),
            (self.max_events, 0, 128),
            (self.max_bytes, 1, MAX_SNAPSHOT_BYTES),
        ))


def _bounded_text(value: object) -> bool:
    return type(value) is str and 0 < len(value) <= 128


def _bounded_assets(assets: object, limit: int) -> bool:
    return (type(assets) is tuple and len(assets) <= limit
            and all(type(ref) is AssetRef and type(ref.version) is int
                    and _bounded_text(ref.asset_id) and _bounded_text(ref.digest)
                    for ref in assets))


def _valid_capture(capture: object, bounds: Bounds) -> bool:
    # Bound the collections before inspect_capture builds sets from them.
    if (type(capture) is not CaptureObservation
            or type(capture.document) is not DocumentObservation
            or type(capture.assets) is not AssetSetObservation
            or type(capture.outcome) is not str):
        return False
    doc = capture.document
    if (type(doc.canonical_bytes) is not bytes or len(doc.canonical_bytes) > bounds.max_bytes
            or type(doc.referenced_asset_ids) is not tuple
            or len(doc.referenced_asset_ids) > bounds.max_assets
            or not all(map(_bounded_text, doc.referenced_asset_ids))
            or not _bounded_assets(capture.assets.assets, bounds.max_assets)):
        return False
    if capture.pin is not None and (
            type(capture.pin) is not PinObservation
            or not _bounded_assets(capture.pin.assets, bounds.max_assets)):
        return False
    return inspect_capture(capture).valid and capture.outcome == 'published'


def observe_captured_pages(capture, transfer, events, target, expected, prior, reducer, *,
                           bounds, interrupt_after=None):
    """Verify a published cut before replaying its tail with a pure scalar reducer.

    The capture supplies the expected cut. The transfer supplies its own length,
    digest, pages and metadata. The caller supplies the independent target scalar.
    Only the T12 observer can promote it.
    """
    def refuse(status):
        return {'evidenceClass': 'fixture', 'status': status, 'visible': prior}

    if type(bounds) is not Bounds or not bounds.valid():
        return refuse('invalid_bounds')
    if not _valid_capture(capture, bounds):
        return refuse('invalid_capture')
    if (type(transfer) is not TransferObservation or type(transfer.cancelled) is not bool
            or type(transfer.pages) is not tuple or len(transfer.pages) > bounds.max_pages):
        return refuse('invalid_input')

    assembler = SnapshotPageAssembler(transfer.identity, transfer.declared_length,
                                      transfer.expected_digest, max_length=bounds.max_bytes)
    if assembler.status != 'receiving':
        return refuse(assembler.status)

    doc = capture.document
    scope = doc.scope
    if transfer.identity != SnapshotIdentity(scope.guild_id, scope.board_id,
                                             scope.lineage_id, doc.revision):
        return refuse('scope_mismatch')
    if type(transfer.document_version) is not int or transfer.document_version != doc.version:
        return refuse('version_mismatch')
    if transfer.declared_length != len(doc.canonical_bytes):
        return refuse('content_mismatch')

    # T5 already checked unique IDs, reachability and pin coverage. Check count
    # as well as set equality so repeated references cannot disappear in a set.
    captured = capture.assets.assets
    if (not _bounded_assets(transfer.assets, bounds.max_assets)
            or len(transfer.assets) != len(captured) or set(transfer.assets) != set(captured)):
        return refuse('asset_mismatch')

    remaining = bounds.max_bytes
    for page in transfer.pages:
        if type(page) is not SnapshotPage or type(page.data) is not bytes:
            return refuse('invalid_page')
        remaining -= len(page.data)
        if remaining < 0:
            return refuse('invalid_input')
        status = assembler.add(page)
        if status not in ('accepted', 'duplicate'):
            return refuse(status)

    if transfer.cancelled:
        assembler.cancel()
    payload = assembler.assembled_bytes
    if payload is not None and payload != doc.canonical_bytes:
        return refuse('content_mismatch')

    # observe_pages charges the assembled bytes once, so only add back unique
    # bytes. Overlap and retries still consume the budget available to the tail.
    return observe_pages(assembler, events, target, expected, prior, reducer,
                         max_bytes=remaining + assembler.received_bytes,
                         max_events=bounds.max_events, interrupt_after=interrupt_after)
