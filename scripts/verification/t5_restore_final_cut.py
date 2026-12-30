"""Compare bounded, independently supplied synthetic T5 restore observations.

This module allocates no identifiers, performs no I/O, and makes no recovery
decision. Missing evidence and uncertain outcomes stay unresolved.
"""

from dataclasses import dataclass


MAX_ROWS = 4096
MAX_REVISION = 2**63 - 1


@dataclass(frozen=True)
class Board:
    scope: tuple[str, str]
    active_lineage: str
    active_revision: int
    policy_generation: int
    projection: tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class Lineage:
    scope: tuple[str, str]
    lineage: str
    parent: str | None
    initial_revision: int
    final_revision: int | None
    source_checkpoint: str | None = None
    projection: tuple[tuple[str, str], ...] = ()


@dataclass(frozen=True)
class Lifecycle:
    scope: tuple[str, str]
    operation: str
    source_checkpoint: str
    old_lineage: str
    new_lineage: str
    revision: int


@dataclass(frozen=True)
class Receipt:
    scope: tuple[str, str]
    operation: str
    lineage: str
    revision: int
    new_lineage: str


@dataclass(frozen=True)
class Outbox:
    scope: tuple[str, str]
    operation: str
    lineage: str
    revision: int
    new_lineage: str


@dataclass(frozen=True)
class Audit:
    scope: tuple[str, str]
    operation: str
    lineage: str
    revision: int
    new_lineage: str
    action: str


@dataclass(frozen=True)
class Capture:
    boards: tuple[Board, ...]
    lineages: tuple[Lineage, ...]
    events: tuple[Lifecycle, ...]
    receipts: tuple[Receipt, ...]
    outbox: tuple[Outbox, ...]
    audits: tuple[Audit, ...]


@dataclass(frozen=True)
class ExpectedRestore:
    scope: tuple[str, str]
    operation: str
    source_checkpoint: str
    projection: tuple[tuple[str, str], ...]


@dataclass(frozen=True)
class Result:
    status: str
    findings: tuple[str, ...]


def _name(value: object) -> bool:
    return type(value) is str and 0 < len(value) <= 256


def _counter(value: object) -> bool:
    return type(value) is int and 0 <= value <= MAX_REVISION


def _scope(value: object) -> bool:
    return (isinstance(value, tuple) and len(value) == 2
            and all(_name(part) for part in value))


def _projection(value: object) -> bool:
    return (isinstance(value, tuple) and len(value) <= MAX_ROWS
            and all(isinstance(pair, tuple) and len(pair) == 2
                    and _name(pair[0]) and _name(pair[1]) for pair in value)
            and len({pair[0] for pair in value}) == len(value))


def _optional_name(value: object) -> bool:
    return value is None or _name(value)


def _validate_capture(capture: object) -> None:
    if not isinstance(capture, Capture):
        raise ValueError("invalid capture")
    collections = (capture.boards, capture.lineages, capture.events,
                   capture.receipts, capture.outbox, capture.audits)
    if any(not isinstance(rows, tuple) or len(rows) > MAX_ROWS for rows in collections):
        raise ValueError("invalid capture bounds")
    if not capture.boards:
        raise ValueError("capture has no boards")
    board_scopes = set()
    for board in capture.boards:
        if (not isinstance(board, Board) or not _scope(board.scope)
                or not _name(board.active_lineage) or not _counter(board.active_revision)
                or not _counter(board.policy_generation) or not _projection(board.projection)):
            raise ValueError("invalid board observation")
        if board.scope in board_scopes:
            raise ValueError("duplicate board observation")
        board_scopes.add(board.scope)
    for lineage in capture.lineages:
        if (not isinstance(lineage, Lineage) or not _scope(lineage.scope)
                or not _name(lineage.lineage) or not _optional_name(lineage.parent)
                or not _counter(lineage.initial_revision)
                or (lineage.final_revision is not None and not _counter(lineage.final_revision))
                or not _optional_name(lineage.source_checkpoint)
                or not _projection(lineage.projection)):
            raise ValueError("invalid lineage observation")
    for event in capture.events:
        if (not isinstance(event, Lifecycle) or not _scope(event.scope)
                or not all(_name(v) for v in (event.operation, event.source_checkpoint,
                                               event.old_lineage, event.new_lineage))
                or not _counter(event.revision)):
            raise ValueError("invalid lifecycle observation")
    for row in capture.receipts + capture.outbox:
        if (not isinstance(row, (Receipt, Outbox)) or not _scope(row.scope)
                or not all(_name(v) for v in (row.operation, row.lineage, row.new_lineage))
                or not _counter(row.revision)):
            raise ValueError("invalid receipt or outbox observation")
    for audit in capture.audits:
        if (not isinstance(audit, Audit) or not _scope(audit.scope)
                or not all(_name(v) for v in (audit.operation, audit.lineage,
                                               audit.new_lineage, audit.action))
                or not _counter(audit.revision)):
            raise ValueError("invalid audit observation")
    lineage_keys = [(lineage.scope, lineage.lineage) for lineage in capture.lineages]
    if len(set(lineage_keys)) != len(lineage_keys):
        raise ValueError("duplicate lineage observation")


def compare(before: Capture, after: Capture, expected: ExpectedRestore,
            *, outcome: str = "committed") -> Result:
    """Compare one restore attempt; only caller-provided observations are read.

    ``outcome`` is ``committed``, ``rolled_back`` (proven rollback), or
    ``uncertain``. An uncertain attempt is never inferred to have succeeded or
    rolled back from an incomplete observation.
    """
    _validate_capture(before)
    _validate_capture(after)
    if (not isinstance(expected, ExpectedRestore) or not _scope(expected.scope)
            or not _name(expected.operation) or not _name(expected.source_checkpoint)
            or not _projection(expected.projection)
            or type(outcome) is not str or outcome not in {"committed", "rolled_back", "uncertain"}):
        raise ValueError("invalid expected restore")

    before_by_scope = {board.scope: board for board in before.boards}
    after_by_scope = {board.scope: board for board in after.boards}
    target_scopes = set(before_by_scope) & set(after_by_scope)
    if len(target_scopes) != len(before_by_scope) or len(target_scopes) != len(after_by_scope):
        raise ValueError("board capture scopes differ")

    findings = []
    for scope in target_scopes:
        if scope != expected.scope:
            if before_by_scope[scope] != after_by_scope[scope]:
                findings.append("unrelated board changed")
    target_scope = expected.scope
    if target_scope not in before_by_scope or target_scope not in after_by_scope:
        raise ValueError("target board missing from capture")
    prior = before_by_scope[target_scope]
    current = after_by_scope[target_scope]

    prior_lineages = [row for row in before.lineages
                      if row.scope == target_scope and row.lineage == prior.active_lineage]
    if len(prior_lineages) != 1 or prior_lineages[0].final_revision is not None:
        return Result("contradictory", ("before capture lacks one active lineage record",))

    if outcome == "uncertain":
        return Result("unresolved", ("restore outcome is uncertain",))

    operation_rows = (
        [row for row in after.events if row.scope == target_scope and row.operation == expected.operation],
        [row for row in after.receipts if row.scope == target_scope and row.operation == expected.operation],
        [row for row in after.outbox if row.scope == target_scope and row.operation == expected.operation],
        [row for row in after.audits if row.scope == target_scope and row.operation == expected.operation],
    )
    if any(any(row.scope == target_scope and row.operation == expected.operation
               for row in rows) for rows in (before.events, before.receipts, before.outbox, before.audits)):
        findings.append("operation identity was already present before this attempt")

    if outcome == "rolled_back":
        if before != after:
            findings.append("proven rollback changed captured state")
        if any(operation_rows):
            findings.append("proven rollback left acceptance evidence")
        return Result("contradictory", tuple(findings)) if findings else Result("rolled_back", ())

    if findings:
        return Result("contradictory", tuple(findings))
    if any(len(rows) > 1 for rows in operation_rows):
        return Result("contradictory", ("operation identity observed more than once",))
    if any(not rows for rows in operation_rows):
        return Result("unresolved", ("lifecycle, receipt, outbox, or audit evidence is missing",))

    event, receipt, outbox, audit = (rows[0] for rows in operation_rows)
    expected_revision = prior.active_revision + 1
    linked = all((row.scope == target_scope and row.operation == expected.operation
                  and row.lineage == prior.active_lineage and row.revision == expected_revision
                  and row.new_lineage == event.new_lineage)
                 for row in (receipt, outbox, audit))
    if (event.old_lineage != prior.active_lineage or event.revision != expected_revision
            or event.source_checkpoint != expected.source_checkpoint or not linked
            or audit.action != "document_restore"):
        return Result("contradictory", ("transition records do not point to the expected restore cut",))
    if (current.active_revision != 0 or current.active_lineage != event.new_lineage
            or current.policy_generation != prior.policy_generation + 1
            or current.projection != expected.projection):
        return Result("contradictory", ("active lineage baseline or policy generation differs",))

    lineage_by_id = {(row.scope, row.lineage): row for row in after.lineages}
    old = lineage_by_id.get((target_scope, prior.active_lineage))
    new = lineage_by_id.get((target_scope, event.new_lineage))
    if any(row.scope == target_scope and row.lineage == event.new_lineage
           for row in before.lineages):
        return Result("contradictory", ("new lineage was already present before restore",))
    if (old is None or old.final_revision != expected_revision
            or old.parent != prior_lineages[0].parent
            or old.initial_revision != prior_lineages[0].initial_revision
            or old.source_checkpoint != prior_lineages[0].source_checkpoint
            or old.projection != prior_lineages[0].projection
            or new is None or new.parent != prior.active_lineage
            or new.initial_revision != 0 or new.final_revision is not None
            or new.source_checkpoint != expected.source_checkpoint
            or new.projection != expected.projection):
        return Result("contradictory", ("lineage records do not establish the exact final cut and baseline",))
    return Result("verified", ())
