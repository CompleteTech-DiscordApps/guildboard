"""Compare recovered operation order in supplied restore observations."""

from dataclasses import dataclass

from scripts.verification.t11_restore_observations import (
    Inventory,
    _name,
    _validate_inventory,
)


@dataclass(frozen=True)
class OrderComparison:
    """Bounded order summary with positions only; contains no board content."""

    matched_prefix: int
    acknowledged_count: int
    recovered_count: int
    reordered_count: int
    collision_count: int
    different_count: int
    extra_restored_count: int
    missing_coverage_count: int
    safe_positions: tuple[int, ...]
    status: str


def compare_order(scope, acknowledgments, recovered):
    """Compare operation order for one guild, board and lineage.

    Only overlapping declared coverage is compared. Exact duplicate rows are
    deduplicated, and distinct identities at one position are reported as a
    collision. The result contains bounded counts and safe numeric positions.
    """
    if not isinstance(scope, tuple) or len(scope) != 3 or not all(map(_name, scope)):
        raise ValueError('invalid trial scope')
    _validate_inventory(acknowledgments)
    _validate_inventory(recovered)

    def select(inventory):
        if (inventory.guild, inventory.board) != scope[:2]:
            return (), None
        rows = {row for row in inventory.rows if row.identity[:3] == scope}
        other_lineage_only = not rows and any(
            row.guild == scope[0] and row.board == scope[1] and row.lineage != scope[2]
            for row in inventory.rows
        )
        return (tuple(sorted(rows, key=lambda row: (row.position, row.identity))),
                None if other_lineage_only else inventory.covered_through)

    expected_rows, expected_coverage = select(acknowledgments)
    recovered_rows, recovered_coverage = select(recovered)
    missing_coverage = int(
        expected_coverage is None or recovered_coverage is None
        or expected_coverage != recovered_coverage
    )
    through = (-1 if expected_coverage is None or recovered_coverage is None
               else min(expected_coverage, recovered_coverage))
    expected = tuple(row for row in expected_rows if row.position <= through)
    actual = tuple(row for row in recovered_rows if row.position <= through)

    def by_position(rows):
        positions = {}
        for row in rows:
            positions.setdefault(row.position, set()).add(row.identity)
        return positions

    expected_positions = by_position(expected)
    actual_positions = by_position(actual)
    collisions = {
        position
        for positions in (expected_positions, actual_positions)
        for position, identities in positions.items()
        if len(identities) > 1
    }
    expected_clean = tuple(row for row in expected if row.position not in collisions)
    actual_clean = tuple(row for row in actual if row.position not in collisions)
    expected_ids = tuple(row.identity for row in expected_clean)
    actual_ids = tuple(row.identity for row in actual_clean)

    collision_floor = min(collisions) if collisions else None
    expected_prefix = tuple(row.identity for row in expected_clean
                            if collision_floor is None or row.position < collision_floor)
    actual_prefix = tuple(row.identity for row in actual_clean
                          if collision_floor is None or row.position < collision_floor)
    matched_prefix = 0
    for expected_id, actual_id in zip(expected_prefix, actual_prefix):
        if expected_id != actual_id:
            break
        matched_prefix += 1

    expected_rank = {identity: index for index, identity in enumerate(expected_ids)}
    actual_rank = {identity: index for index, identity in enumerate(actual_ids)}
    reordered = {
        identity for identity in expected_rank.keys() & actual_rank.keys()
        if expected_rank[identity] != actual_rank[identity]
    }
    reordered_positions = {
        row.position for row in (*expected_clean, *actual_clean)
        if row.identity in reordered
    }

    different_positions = set()
    for position in expected_positions.keys() & actual_positions.keys():
        if position in collisions or expected_positions[position] == actual_positions[position]:
            continue
        expected_here = expected_positions[position]
        actual_here = actual_positions[position]
        moved = any(identity in actual_ids and identity not in actual_here
                    for identity in expected_here)
        moved = moved or any(identity in expected_ids and identity not in expected_here
                             for identity in actual_here)
        if not moved:
            different_positions.add(position)

    expected_set = set(expected_ids)
    actual_set = set(actual_ids)
    extra_positions = {row.position for row in actual_clean if row.identity not in expected_set}
    extra_count = len(actual_set - expected_set)
    count_cap = 100000
    safe_positions = tuple(sorted(
        collisions | reordered_positions | different_positions | extra_positions
    )[:100])

    if collisions:
        status = 'position_collision'
    elif missing_coverage:
        status = 'missing_coverage'
    elif reordered:
        status = 'reordered'
    elif different_positions:
        status = 'different_at_position'
    elif extra_count:
        status = 'extra_restored_tail'
    else:
        status = 'match'

    return OrderComparison(
        matched_prefix=min(matched_prefix, count_cap),
        acknowledged_count=min(len(expected), count_cap),
        recovered_count=min(len(actual), count_cap),
        reordered_count=min(len(reordered), count_cap),
        collision_count=min(len(collisions), count_cap),
        different_count=min(len(different_positions), count_cap),
        extra_restored_count=min(extra_count, count_cap),
        missing_coverage_count=missing_coverage,
        safe_positions=safe_positions,
        status=status,
    )
