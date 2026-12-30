"""Calculate an RPO point from independent synthetic canary evidence."""

from dataclasses import dataclass
from datetime import datetime, timedelta

from scripts.verification.t11_restore_observations import Inventory, Row


@dataclass(frozen=True)
class Canary:
    row: Row
    original_commit_at: datetime | None
    restored_at: datetime | None
    verified: bool


@dataclass(frozen=True)
class RecoveryPoint:
    selected: Canary | None
    age: timedelta | None
    unknown_reason: str | None


def _name(value):
    return type(value) is str and 0 < len(value) <= 256


def _utc_datetime(value):
    return (isinstance(value, datetime) and value.tzinfo is not None
            and value.utcoffset() == timedelta(0))


def _valid_row(row):
    return (isinstance(row, Row) and all(_name(part) for part in row.identity)
            and type(row.position) is int and 0 <= row.position <= 2**63 - 1)


def _unknown(reason):
    return RecoveryPoint(None, None, reason)


def calculate(scope, cut, fault_at, canaries, recovered):
    """Select the newest corroborated pre-fault canary at or before ``cut``.

    ``canaries`` are independent sightings. ``recovered`` is an independently
    supplied restore inventory. A positive exact row match is evidence even if
    its position lies above the inventory's declared completeness watermark.
    This function performs no I/O and makes no production recovery claim.
    """
    if (not isinstance(scope, tuple) or len(scope) != 3 or not all(map(_name, scope))
            or type(cut) is not int or not 0 <= cut <= 2**63 - 1
            or not _utc_datetime(fault_at)
            or not isinstance(canaries, tuple) or len(canaries) > 100000
            or not isinstance(recovered, Inventory)
            or not _name(recovered.guild) or not _name(recovered.board)
            or type(recovered.covered_through) is not int
            or not 0 <= recovered.covered_through <= 2**63 - 1
            or not isinstance(recovered.rows, tuple) or len(recovered.rows) > 100000):
        raise ValueError("invalid recovery point evidence")

    if any(not _valid_row(row) for row in recovered.rows):
        raise ValueError("invalid recovery point evidence")
    if any(not isinstance(item, Canary) or not _valid_row(item.row)
           or type(item.verified) is not bool
           or (item.original_commit_at is not None and not _utc_datetime(item.original_commit_at))
           or (item.restored_at is not None and not _utc_datetime(item.restored_at))
           for item in canaries):
        raise ValueError("invalid recovery point evidence")

    if (recovered.guild, recovered.board) != scope[:2]:
        return _unknown("recovered_inventory_out_of_scope")

    scoped = tuple(item for item in canaries if item.row.identity[:3] == scope)
    verified = tuple(item for item in scoped if item.verified)

    # Detect disagreement across every verified sighting before eligibility
    # filters such as restore time, cut position, or pre-fault commit time.
    commit_times = {}
    positions = {}
    for item in verified:
        commit_times.setdefault(item.row.identity, set()).add(item.original_commit_at)
        positions.setdefault(item.row.identity, set()).add(item.row.position)
    if any(len(values) > 1 for values in commit_times.values()):
        return _unknown("conflicting_original_commit_time")
    if any(len(values) > 1 for values in positions.values()):
        return _unknown("conflicting_canary_position")
    if any(item.original_commit_at is None or item.restored_at is None for item in verified):
        return _unknown("missing_trusted_timing")
    if any(item.original_commit_at > fault_at for item in verified):
        return _unknown("inconsistent_trusted_timing")

    recovered_rows = {(row.identity, row.position) for row in recovered.rows
                      if row.identity[:3] == scope}
    eligible = tuple(item for item in verified
                     if item.row.position <= cut and item.restored_at >= fault_at
                     and (item.row.identity, item.row.position) in recovered_rows)
    if not eligible:
        return _unknown("no_corroborated_canary")

    selected = max(eligible, key=lambda item: (item.original_commit_at,
                                               item.row.position, item.row.identity))
    return RecoveryPoint(selected, fault_at - selected.original_commit_at, None)
