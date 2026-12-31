"""Assemble bounded synthetic snapshot pages before the offline observer."""
from dataclasses import dataclass
from hashlib import sha256
import re

from scripts.verification.t12_snapshot_observations import Blob, Snapshot, observe


MAX_SNAPSHOT_BYTES = 65536
_DIGEST = re.compile(r'^[0-9a-f]{64}$')


@dataclass(frozen=True)
class SnapshotIdentity:
    guild: str
    board: str
    lineage: str
    revision: int


@dataclass(frozen=True)
class SnapshotPage:
    identity: SnapshotIdentity
    offset: int
    data: bytes


class SnapshotPageAssembler:
    """Collect independently delivered byte ranges for one scoped snapshot cut."""

    def __init__(self, identity, declared_length, expected_digest, *,
                 max_length=MAX_SNAPSHOT_BYTES):
        self.identity = identity
        self.declared_length = declared_length
        self.expected_digest = expected_digest
        self._bytes = {}
        self._cancelled = False
        self.status = 'receiving'
        if (not _valid_identity(identity) or type(declared_length) is not int
                or type(max_length) is not int or not 0 < max_length <= MAX_SNAPSHOT_BYTES
                or not 0 < declared_length <= max_length
                or type(expected_digest) is not str or not _DIGEST.fullmatch(expected_digest)):
            self.status = 'invalid_declaration'

    @property
    def received_bytes(self):
        return len(self._bytes)

    @property
    def received_ranges(self):
        if not self._bytes:
            return ()
        positions = sorted(self._bytes)
        ranges = []
        start = previous = positions[0]
        for position in positions[1:]:
            if position != previous + 1:
                ranges.append((start, previous + 1))
                start = position
            previous = position
        ranges.append((start, previous + 1))
        return tuple(ranges)

    @property
    def assembled_bytes(self):
        if self.status != 'receiving' or self.received_bytes != self.declared_length:
            return None
        return bytes(self._bytes[index] for index in range(self.declared_length))

    def add(self, page):
        if self._cancelled:
            return 'cancelled'
        if self.status != 'receiving':
            return self.status
        if (type(page) is not SnapshotPage or not _valid_identity(page.identity)
                or type(page.offset) is not int or type(page.data) is not bytes):
            return 'invalid_page'
        if page.identity != self.identity:
            return 'scope_mismatch'
        if not page.data:
            return 'zero_progress'
        end = page.offset + len(page.data)
        if page.offset < 0 or end > self.declared_length:
            return 'out_of_bounds'
        if any(self._bytes.get(page.offset + i, value) != value
               for i, value in enumerate(page.data)):
            return 'overlap_conflict'
        previous_count = self.received_bytes
        for i, value in enumerate(page.data):
            self._bytes.setdefault(page.offset + i, value)
        return 'duplicate' if self.received_bytes == previous_count else 'accepted'

    def cancel(self):
        self._bytes.clear()
        self._cancelled = True
        self.status = 'cancelled'


def observe_pages(assembler, events, target, expected, prior, reducer, **kwargs):
    """Call the existing reducer observer only after complete verified assembly."""
    def result(status):
        return {'evidenceClass': 'fixture', 'status': status, 'visible': prior}

    if type(assembler) is not SnapshotPageAssembler:
        return result('invalid_input')
    if assembler.status == 'cancelled':
        return result('cancelled')
    if assembler.status != 'receiving':
        return result(assembler.status)
    payload = assembler.assembled_bytes
    if payload is None:
        return result('incomplete')
    if sha256(payload).hexdigest() != assembler.expected_digest:
        return result('digest_mismatch')
    snapshot = Snapshot(assembler.identity.guild, assembler.identity.board,
                        assembler.identity.lineage, assembler.identity.revision,
                        Blob(payload, assembler.declared_length, assembler.expected_digest))
    return observe(snapshot, events, target, expected, prior, reducer,
                   scope=(assembler.identity.guild, assembler.identity.board,
                          assembler.identity.lineage), **kwargs)


def _valid_identity(identity):
    return (type(identity) is SnapshotIdentity
            and all(type(part) is str and 0 < len(part) <= 128
                    for part in (identity.guild, identity.board, identity.lineage))
            and type(identity.revision) is int and identity.revision >= 0)
