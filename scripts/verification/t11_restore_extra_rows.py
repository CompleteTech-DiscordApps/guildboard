"""Check synthetic restored rows against an independent commit inventory."""

from collections import Counter
from dataclasses import dataclass

from scripts.verification.t11_restore_observations import (
    Inventory, Row, _integer, _name, _validate_inventory,
)


@dataclass(frozen=True)
class PositionMismatch:
    committed: Row
    restored: Row


@dataclass(frozen=True)
class ExtraRows:
    """Disjoint findings for scoped observations, ordered by restored row.

    Gaps name the inputs lacking complete coverage through the cut. A row
    past the cut goes to outside_cut first. Within the cut, a gap on both
    sides puts the row in beyond_source.
    """

    compared_through: int | None
    gaps: tuple[str, ...]
    matched: tuple[Row, ...]
    unexpected: tuple[Row, ...]
    misplaced: tuple[PositionMismatch, ...]
    ambiguous: tuple[Row, ...]
    beyond_source: tuple[Row, ...]
    beyond_restored: tuple[Row, ...]
    outside_cut: tuple[Row, ...]


def _coverage(inventory, through):
    if through is None:
        return None
    if not _integer(through):
        raise ValueError('invalid coverage limit')
    return min(inventory.covered_through, through)


def _duplicates(values):
    return {value for value, count in Counter(values).items() if count > 1}


def compare_extra_rows(scope: tuple[str, str, str], committed_source: Inventory,
                       restored: Inventory, *, cut: int, committed_through: int | None,
                       restored_through: int | None) -> ExtraRows:
    """Compare one (guild, board, lineage) through an inclusive recovery cut.

    The caller supplies independent, verified inventories and inclusive limits
    for their complete prefixes from zero. The source must cover all commits,
    including those without an acknowledgment. Use None for an unestablished
    prefix, including an acknowledgment-only reference. Neither limit can
    extend an inventory's own coverage.

    Compare only restored rows in the shared prefix. Verified source rows
    anywhere in this lineage can establish a known identity. Check each side
    separately for repeated identities and positions. Even identical repeats
    are ambiguous and retain their restored multiplicity. These diagnostics
    cannot establish provenance or approve recovery.
    """
    if (not isinstance(scope, tuple) or len(scope) != 3 or not all(map(_name, scope))
            or not _integer(cut)):
        raise ValueError('invalid scope or cut')
    if committed_source is restored:
        raise ValueError('independent inventories required')
    for inventory in (committed_source, restored):
        _validate_inventory(inventory)
        if (inventory.guild, inventory.board) != scope[:2]:
            raise ValueError('inventory scope mismatch')

    source_end = _coverage(committed_source, committed_through)
    restored_end = _coverage(restored, restored_through)
    limits = (('source', source_end), ('restored', restored_end))
    gaps = tuple(label for label, end in limits if end is None or end < cut)
    shared_end = (None if source_end is None or restored_end is None
                  else min(cut, source_end, restored_end))

    shared = []
    beyond_source = []
    beyond_restored = []
    outside_cut = []
    for row in sorted(r for r in restored.rows if r.identity[:3] == scope):
        if row.position > cut:
            outside_cut.append(row)
        elif source_end is None or row.position > source_end:
            beyond_source.append(row)
        elif restored_end is None or row.position > restored_end:
            beyond_restored.append(row)
        else:
            shared.append(row)

    # Count each side separately so a matching pair is never a duplicate.
    source = [row for row in committed_source.rows if row.identity[:3] == scope]
    repeated_ids = _duplicates(row.identity for row in source)
    repeated_ids.update(_duplicates(row.identity for row in shared))
    source_collisions = _duplicates(row.position for row in source)
    restored_collisions = _duplicates(row.position for row in shared)
    by_identity = {row.identity: row for row in source if row.identity not in repeated_ids}

    matched = []
    unexpected = []
    misplaced = []
    ambiguous = []
    for row in shared:
        original = by_identity.get(row.identity)
        if (row.identity in repeated_ids or row.position in restored_collisions
                or row.position in source_collisions
                or (original is not None and original.position in source_collisions)):
            ambiguous.append(row)
        elif original is None:
            unexpected.append(row)
        elif original.position != row.position:
            misplaced.append(PositionMismatch(original, row))
        else:
            matched.append(row)

    return ExtraRows(shared_end, gaps, tuple(matched), tuple(unexpected), tuple(misplaced),
                     tuple(ambiguous), tuple(beyond_source), tuple(beyond_restored),
                     tuple(outside_cut))
