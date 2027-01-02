"""Offline accounting of independently observed snapshot byte ranges.

This module does not implement a transfer protocol or install a snapshot. The
header and ranges are synthetic observations supplied by the caller. A complete
result means only that these observations cover the declared bytes and match the
header digest under the supplied current policy generation.
"""
from dataclasses import dataclass
from hashlib import sha256
import re


MAX_TOTAL_BYTES = 1024 * 1024
MAX_RANGES = 4096
MAX_RANGE_BYTES = 64 * 1024
_HEX_256 = re.compile(r"[0-9a-f]{64}\Z")
_COUNTER = re.compile(r"(?:0|[1-9][0-9]*)\Z")


@dataclass(frozen=True)
class RecoverySnapshotHeaderV1:
    version: int
    type: str
    requestId: str
    boardId: str
    lineageId: str
    snapshotId: str
    schemaVersion: int
    view: str
    revision: str
    policyGeneration: str
    contentDigest: str
    totalBytes: int
    chunkCount: int
    assetCount: int
    assetManifestDigest: str


@dataclass(frozen=True)
class RangeObservation:
    requestId: str
    boardId: str
    lineageId: str
    snapshotId: str
    view: str
    revision: str
    policyGeneration: str
    start: int
    data: bytes


def _valid_header(header):
    if type(header) is not RecoverySnapshotHeaderV1:
        return False
    if (type(header.version) is not int or header.version != 1
            or header.type != 'recovery.snapshot.header'
            or type(header.schemaVersion) is not int or header.schemaVersion != 1
            or header.view not in ('full', 'projected')):
        return False
    for field in ('requestId', 'boardId', 'lineageId', 'snapshotId'):
        value = getattr(header, field)
        if type(value) is not str or not value or len(value) > 128:
            return False
    for value in (header.revision, header.policyGeneration):
        if type(value) is not str or not _COUNTER.fullmatch(value):
            return False
        if int(value) > 2**64 - 1:
            return False
    if (type(header.totalBytes) is not int or not 0 <= header.totalBytes <= MAX_TOTAL_BYTES
            or type(header.chunkCount) is not int or not 0 <= header.chunkCount <= MAX_RANGES
            or type(header.assetCount) is not int or header.assetCount < 0
            or type(header.contentDigest) is not str
            or not _HEX_256.fullmatch(header.contentDigest)
            or type(header.assetManifestDigest) is not str
            or not _HEX_256.fullmatch(header.assetManifestDigest)):
        return False
    return True


def _missing_ranges(seen):
    missing = []
    start = None
    for index, present in enumerate(seen):
        if not present and start is None:
            start = index
        elif present and start is not None:
            missing.append((start, index))
            start = None
    if start is not None:
        missing.append((start, len(seen)))
    return tuple(missing)


def observe_transfer(header, ranges, *, current_policy_generation):
    """Account for bounded range observations against one recovery header.

    Exact repeated ranges are counted once. Consistent partial overlaps are also
    counted once per byte; any differing overlapping byte invalidates the set.
    Missing coverage is reported without digest comparison. Policy is checked
    again at the completion boundary represented by current_policy_generation.
    """
    result = {
        'evidenceClass': 'fixture',
        'status': 'invalid_input',
        'coveredBytes': 0,
        'missingRanges': (),
        'duplicateRanges': 0,
        'digestStatus': 'not_checked',
    }
    if (not _valid_header(header) or type(ranges) is not tuple
            or len(ranges) > MAX_RANGES
            or type(current_policy_generation) is not str
            or not _COUNTER.fullmatch(current_policy_generation)
            or int(current_policy_generation) > 2**64 - 1):
        return result

    identity = (header.requestId, header.boardId, header.lineageId,
                header.snapshotId, header.view, header.revision,
                header.policyGeneration)
    total_observed = 0
    for item in ranges:
        if (type(item) is not RangeObservation or type(item.start) is not int
                or type(item.data) is not bytes or not item.data
                or len(item.data) > MAX_RANGE_BYTES or item.start < 0
                or item.start > header.totalBytes
                or len(item.data) > header.totalBytes - item.start):
            return result
        observed_identity = (item.requestId, item.boardId, item.lineageId,
                             item.snapshotId, item.view, item.revision,
                             item.policyGeneration)
        if observed_identity != identity:
            result['status'] = 'scope_mismatch'
            return result
        total_observed += len(item.data)
        if total_observed > MAX_TOTAL_BYTES * 2:
            return result

    # Header and every range are bounded before either coverage buffer is made.
    content = bytearray(header.totalBytes)
    seen = bytearray(header.totalBytes)
    exact_ranges = set()
    covered = 0
    for item in ranges:
        key = (item.start, item.data)
        if key in exact_ranges:
            result['duplicateRanges'] += 1
            continue
        exact_ranges.add(key)
        for offset, byte in enumerate(item.data, item.start):
            if seen[offset]:
                if content[offset] != byte:
                    result['status'] = 'contradictory_overlap'
                    result['coveredBytes'] = covered
                    return result
            else:
                seen[offset] = 1
                content[offset] = byte
                covered += 1

    result['coveredBytes'] = covered
    result['missingRanges'] = _missing_ranges(seen)
    if result['missingRanges']:
        result['status'] = 'incomplete'
        return result

    if current_policy_generation != header.policyGeneration:
        result['status'] = 'policy_stale'
        return result
    result['digestStatus'] = 'matched'
    if sha256(content).hexdigest() != header.contentDigest:
        result['status'] = 'digest_mismatch'
        result['digestStatus'] = 'mismatch'
        return result
    result['status'] = 'complete'
    return result
