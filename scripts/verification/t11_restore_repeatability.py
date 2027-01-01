"""Compare two synthetic restores against one fixed acknowledgment inventory."""

from dataclasses import dataclass

from scripts.verification.t11_restore_observations import Comparison, Inventory, Row, compare


@dataclass(frozen=True)
class Restoration:
    generation: str
    scope: tuple[str, str, str]
    cut: int
    inventory: Inventory


@dataclass(frozen=True)
class InconsistentPosition:
    identity: tuple[str, str, str, str, str]
    first: tuple[Row, ...]
    second: tuple[Row, ...]


@dataclass(frozen=True)
class Repeatability:
    first: Comparison
    second: Comparison
    newly_missing: tuple[Row, ...]
    consistently_missing: tuple[Row, ...]
    inconsistently_positioned: tuple[InconsistentPosition, ...]
    unresolved: tuple[Row, ...]


def _by_identity(rows):
    grouped = {}
    for row in rows:
        grouped.setdefault(row.identity, set()).add(row)
    return grouped


def _observed_rows(result):
    return result.present + result.missing + result.unresolved + result.contradictions


def compare_repeatability(scope, high_water, cut, bound, generation, acknowledgments,
                          restoration_a, restoration_b):
    """Compare two restorations of the same declared synthetic trial.

    Agreement is reported as evidence only. It does not establish that either
    restoration is correct or that the supplied inventories are independent.
    """
    if (not isinstance(scope, tuple) or len(scope) != 3
            or not isinstance(generation, str) or not generation):
        raise ValueError('invalid trial')
    if not isinstance(restoration_a, Restoration) or not isinstance(restoration_b, Restoration):
        raise ValueError('invalid restoration')
    for restoration in (restoration_a, restoration_b):
        if (restoration.generation, restoration.scope, restoration.cut) != (generation, scope, cut):
            raise ValueError('restoration does not match trial')

    # Keep the observations separate: each comparison has its own coverage gaps
    # and contradictions, even when both restorations agree.
    first = compare(scope, high_water, cut, bound, acknowledgments, restoration_a.inventory)
    second = compare(scope, high_water, cut, bound, acknowledgments, restoration_b.inventory)

    first_missing = _by_identity(first.missing)
    second_missing = _by_identity(second.missing)
    first_ids, second_ids = set(first_missing), set(second_missing)
    newly_missing_ids = first_ids ^ second_ids
    consistently_missing_ids = first_ids & second_ids
    newly_missing = tuple(sorted(row for identity in newly_missing_ids
                                 for row in first_missing.get(identity, set()) |
                                 second_missing.get(identity, set())))
    consistently_missing = tuple(sorted(row for identity in consistently_missing_ids
                                        for row in first_missing[identity] |
                                        second_missing[identity]))

    first_rows = _by_identity(_observed_rows(first))
    second_rows = _by_identity(_observed_rows(second))
    inconsistent = []
    for identity in sorted(set(first_rows) & set(second_rows)):
        left, right = tuple(sorted(first_rows[identity])), tuple(sorted(second_rows[identity]))
        if {row.position for row in left} != {row.position for row in right}:
            inconsistent.append(InconsistentPosition(identity, left, right))

    unresolved_ids = set(_by_identity(first.unresolved)) | set(_by_identity(second.unresolved))
    unresolved = tuple(sorted(row for row in _observed_rows(first) + _observed_rows(second)
                              if row.identity in unresolved_ids))
    unresolved = tuple(sorted(set(unresolved)))
    return Repeatability(first, second, newly_missing, consistently_missing,
                         tuple(inconsistent), unresolved)
