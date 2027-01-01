"""Compare synthetic board observations across an independent reopen read."""

from dataclasses import dataclass


@dataclass(frozen=True, order=True)
class BoardState:
    guild: str
    board: str
    lineage: str
    revision: int
    digest: str
    assets: tuple[tuple[str, str], ...]

    @property
    def scope(self):
        return (self.guild, self.board, self.lineage)


@dataclass(frozen=True, order=True)
class Observation:
    guild: str
    board: str
    lineage: str
    reader: str
    revision: int
    digest: str
    assets: tuple[tuple[str, str], ...]

    @property
    def scope(self):
        return (self.guild, self.board, self.lineage)

    @property
    def payload(self):
        return (self.revision, self.digest, tuple(sorted(self.assets)))


@dataclass(frozen=True, order=True)
class Mismatch:
    scope: tuple[str, str, str]
    field: str
    expected: object
    first: object
    fresh: object


@dataclass(frozen=True, order=True)
class Gap:
    scope: tuple[str, str, str]
    code: str


@dataclass(frozen=True, order=True)
class Conflict:
    stage: str
    scope: tuple[str, str, str]
    readers: tuple[str, ...]


@dataclass(frozen=True)
class Comparison:
    transient: tuple[Mismatch, ...]
    persistent: tuple[Mismatch, ...]
    missing_second_reads: tuple[tuple[str, str, str], ...]
    unexpected: tuple[tuple[str, str, str], ...]
    conflicts: tuple[Conflict, ...]
    gaps: tuple[Gap, ...]


_MAX_ROWS = 100_000
_MAX_NAME = 256
_FIELDS = ('revision', 'digest', 'assets')


def _name(value):
    return type(value) is str and 0 < len(value) <= _MAX_NAME


def _revision(value):
    return type(value) is int and 0 <= value <= 2**63 - 1


def _assets(value):
    if not isinstance(value, tuple) or len(value) > _MAX_ROWS:
        return False
    names = set()
    for pair in value:
        if (not isinstance(pair, tuple) or len(pair) != 2
                or not all(_name(part) for part in pair) or pair[0] in names):
            return False
        names.add(pair[0])
    return True


def _validate_state(value):
    if (not isinstance(value, BoardState) or not all(map(_name, value.scope))
            or not _revision(value.revision) or not _name(value.digest)
            or not _assets(value.assets)):
        raise ValueError('invalid expected board state')


def _validate_observation(value):
    if (not isinstance(value, Observation) or not all(map(_name, value.scope))
            or not _name(value.reader) or not _revision(value.revision)
            or not _name(value.digest) or not _assets(value.assets)):
        raise ValueError('invalid board observation')


def _group(rows, stage, expected_scopes, gaps, conflicts):
    grouped = {}
    for row in rows:
        grouped.setdefault(row.scope, []).append(row)
    accepted = {}
    for scope, values in grouped.items():
        if scope not in expected_scopes:
            continue
        payloads = {value.payload for value in values}
        if len(payloads) > 1:
            conflicts.append(Conflict(stage, scope, tuple(sorted({v.reader for v in values}))))
            gaps.add(Gap(scope, 'conflicting_duplicate'))
            continue
        accepted[scope] = tuple(sorted(values, key=lambda item: item.reader))
    return grouped, accepted


def compare(expected, first_reads, fresh_reads):
    """Compare expected state with initial and independently sourced fresh reads.

    Keys always include guild, board and lineage. A fresh observation is usable
    only when its reader identity did not contribute a first read for that key.
    Asset inventories are compared as complete, order-independent version maps.
    """
    if (not isinstance(expected, (tuple, list)) or not isinstance(first_reads, (tuple, list))
            or not isinstance(fresh_reads, (tuple, list))
            or max(len(expected), len(first_reads), len(fresh_reads)) > _MAX_ROWS):
        raise ValueError('invalid observation collections')
    for state in expected:
        _validate_state(state)
    for observation in (*first_reads, *fresh_reads):
        _validate_observation(observation)

    expected_by_scope = {}
    for state in expected:
        if state.scope in expected_by_scope:
            raise ValueError('duplicate expected scope')
        expected_by_scope[state.scope] = state
    expected_scopes = set(expected_by_scope)
    gaps = set()
    conflicts = []
    first_grouped, first_accepted = _group(first_reads, 'first', expected_scopes, gaps, conflicts)
    fresh_grouped, fresh_accepted = _group(fresh_reads, 'fresh', expected_scopes, gaps, conflicts)

    first = {}
    fresh = {}
    missing_second = set()
    for scope in expected_scopes:
        initial_rows = first_accepted.get(scope, ())
        if initial_rows:
            first[scope] = initial_rows[0]
        elif scope not in first_grouped:
            gaps.add(Gap(scope, 'missing_first_read'))

        fresh_rows = fresh_accepted.get(scope, ())
        if not fresh_rows:
            missing_second.add(scope)
            if scope not in fresh_grouped:
                gaps.add(Gap(scope, 'missing_second_read'))
            continue
        initial_readers = {row.reader for row in first_grouped.get(scope, ())}
        independent = tuple(row for row in fresh_rows if row.reader not in initial_readers)
        if not independent:
            missing_second.add(scope)
            gaps.add(Gap(scope, 'reader_not_independent'))
            continue
        if len(independent) != len(fresh_rows):
            gaps.add(Gap(scope, 'reader_not_independent'))
        fresh[scope] = independent[0]

    transient = []
    persistent = []
    for scope in sorted(expected_scopes):
        expected_state = expected_by_scope[scope]
        initial = first.get(scope)
        reopened = fresh.get(scope)
        if reopened is None:
            continue
        for field in _FIELDS:
            target = getattr(expected_state, field)
            if field == 'assets':
                target = tuple(sorted(target))
                first_value = tuple(sorted(initial.assets)) if initial is not None else None
                fresh_value = tuple(sorted(reopened.assets))
            else:
                first_value = getattr(initial, field) if initial is not None else None
                fresh_value = getattr(reopened, field)
            if fresh_value != target:
                persistent.append(Mismatch(scope, field, target, first_value, fresh_value))
            elif initial is not None and first_value != target:
                transient.append(Mismatch(scope, field, target, first_value, fresh_value))

    unexpected = (set(first_grouped) | set(fresh_grouped)) - expected_scopes
    return Comparison(tuple(sorted(transient)), tuple(sorted(persistent)),
                      tuple(sorted(missing_second)), tuple(sorted(unexpected)),
                      tuple(sorted(conflicts)), tuple(sorted(gaps)))
