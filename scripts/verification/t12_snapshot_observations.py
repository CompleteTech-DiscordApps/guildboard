"""Offline E07/F10 fixture observer; no product codec or recovery is implied.

The caller supplies immutable byte blobs with declared lengths and SHA-256 values,
scoped synthetic metadata, an independently computed scalar target, and a reducer.
The reducer receives (None, snapshot bytes), then (scalar, event bytes) in order.
It must be pure and return an integer. The only published value is the prior scalar
until all checks and the final scalar digest comparison succeed.
"""
from dataclasses import dataclass
from hashlib import sha256


@dataclass(frozen=True)
class Blob:
    data: bytes
    length: int
    digest: str


@dataclass(frozen=True)
class Snapshot:
    guild: str
    board: str
    lineage: str
    revision: int
    payload: Blob


@dataclass(frozen=True)
class Event:
    guild: str
    board: str
    lineage: str
    revision: int
    payload: Blob


def _scalar_digest(value):
    return sha256(str(value).encode('ascii')).digest()


def observe(snapshot, events, target, expected, prior, reducer, *, scope=None,
            max_events=128, max_bytes=65536, interrupt_after=None):
    """Return a fixture observation; interrupt_after counts reducer calls before promotion.

    Limits have hard ceilings even when the caller supplies larger values. Declared
    byte digests are fixture integrity checks, not authenticated storage evidence.
    """
    def result(status, visible=prior):
        return {'evidenceClass': 'fixture', 'status': status, 'visible': visible}

    if (type(snapshot) is not Snapshot or type(events) is not tuple
            or type(target) is not int or type(snapshot.revision) is not int
            or snapshot.revision < 0 or target < snapshot.revision
            or type(expected) is not int or type(prior) is not int
            or not callable(reducer) or type(max_events) is not int
            or not 0 <= max_events <= 128 or len(events) > max_events
            or type(max_bytes) is not int or not 0 <= max_bytes <= 65536
            or (interrupt_after is not None and
                (type(interrupt_after) is not int or not 0 <= interrupt_after <= 129))
            or any(type(event) is not Event for event in events)):
        return result('invalid_input')
    if scope is None:
        scope = (snapshot.guild, snapshot.board, snapshot.lineage)
    if (type(scope) is not tuple or len(scope) != 3
            or any(type(part) is not str or not part or len(part) > 128 for part in scope)):
        return result('invalid_input')
    if any((item.guild, item.board, item.lineage) != scope for item in (snapshot, *events)):
        return result('scope_mismatch')
    if (len(events) != target - snapshot.revision or any(
            type(event.revision) is not int or event.revision != snapshot.revision + index
            for index, event in enumerate(events, 1))):
        return result('invalid_tail')
    blobs = (snapshot.payload, *(event.payload for event in events))
    if any(type(blob) is not Blob or type(blob.data) is not bytes for blob in blobs):
        return result('invalid_bytes')
    if sum(len(blob.data) for blob in blobs) > max_bytes:
        return result('invalid_input')
    if any(type(blob.length) is not int or blob.length != len(blob.data)
           or type(blob.digest) is not str or sha256(blob.data).hexdigest() != blob.digest
           for blob in blobs):
        return result('invalid_bytes')
    value = None
    for index, blob in enumerate(blobs):
        if interrupt_after == index:
            return result('interrupted')
        try:
            value = reducer(value, blob.data)
            if type(value) is not int or not -(2**63) <= value < 2**63:
                return result('reducer_failed')
        except Exception:
            return result('reducer_failed')
    if interrupt_after == len(blobs):
        return result('interrupted')
    if not -(2**63) <= expected < 2**63:
        return result('invalid_input')
    if _scalar_digest(value) != _scalar_digest(expected):
        return result('digest_mismatch')
    return result('promoted', value)
