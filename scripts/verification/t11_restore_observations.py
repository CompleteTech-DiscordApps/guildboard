"""Compare independent synthetic recovery inventories; performs no I/O."""

from dataclasses import dataclass


@dataclass(frozen=True, order=True)
class Row:
    guild: str
    board: str
    lineage: str
    actor: str
    operation: str
    position: int

    @property
    def identity(self):
        return (self.guild, self.board, self.lineage, self.actor, self.operation)


@dataclass(frozen=True)
class Inventory:
    guild: str
    board: str
    covered_through: int
    rows: tuple[Row, ...]


@dataclass(frozen=True)
class Comparison:
    present: tuple[Row, ...]
    missing: tuple[Row, ...]
    unresolved: tuple[Row, ...]
    gaps: tuple[str, ...]
    contradictions: tuple[Row, ...]
    loss: str


def _integer(value):
    return type(value) is int and 0 <= value <= 2**63 - 1


def _name(value):
    return type(value) is str and 0 < len(value) <= 256


def _validate_inventory(inventory):
    if (not isinstance(inventory, Inventory) or not _name(inventory.guild)
            or not _name(inventory.board) or not _integer(inventory.covered_through)
            or not isinstance(inventory.rows, tuple) or len(inventory.rows) > 100000):
        raise ValueError('invalid inventory')
    for row in inventory.rows:
        if (not isinstance(row, Row) or not all(_name(part) for part in row.identity)
                or not _integer(row.position)):
            raise ValueError('invalid inventory row')


def compare(scope, high_water, cut, bound, acknowledgments, recovered):
    """Compare verified fixture rows and declared complete prefixes for one trial.

    Caller supplies independent, verified inventories and a trusted trial scope.
    Coverage watermarks include position zero and their declared endpoint.
    """
    if (not isinstance(scope, tuple) or len(scope) != 3 or not all(map(_name, scope))
            or not _integer(high_water) or (cut is not None and
                (not _integer(cut) or cut > high_water))
            or (bound is not None and not _integer(bound))):
        raise ValueError('invalid trial')
    _validate_inventory(acknowledgments)
    _validate_inventory(recovered)
    gaps = []

    def select(inventory, label):
        if (inventory.guild, inventory.board) != scope[:2]:
            gaps.append(label + ': foreign source')
            return set(), None
        if inventory.covered_through < high_water:
            gaps.append(label + ': incomplete coverage')
        return {row for row in inventory.rows if row.identity[:3] == scope}, inventory.covered_through

    expected, _ = select(acknowledgments, 'acknowledgments')
    actual, coverage = select(recovered, 'recovered')
    evidence = expected | actual
    by_identity = {}
    by_position = {}
    for row in evidence:
        by_identity.setdefault(row.identity, set()).add(row.position)
        by_position.setdefault(row.position, set()).add(row.identity)
    disputed = {row for row in evidence if row.position > high_water or len(by_identity[row.identity]) > 1
                or len(by_position[row.position]) > 1}
    eligible = expected - disputed
    present = eligible & actual
    absent = eligible - actual
    missing = {row for row in absent if coverage is not None and row.position <= coverage}
    unresolved = absent - missing
    if unresolved:
        gaps.append('recovered: absence not established for acknowledged rows')
    if disputed:
        loss = 'contradictory'
    elif cut is None:
        loss = 'unknown'
    elif any(row.position <= cut for row in missing):
        loss = 'at_or_before_cut'
    elif bound is not None and any(row.position - cut > bound for row in missing):
        loss = 'outside_bound'
    elif bound is None or gaps:
        loss = 'unknown'
    else:
        loss = 'within_bound' if missing else 'none'
    return Comparison(tuple(sorted(present)), tuple(sorted(missing)), tuple(sorted(unresolved)),
                      tuple(gaps), tuple(sorted(disputed)), loss)
