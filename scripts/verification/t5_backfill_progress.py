"""Synthetic, pure Python model of bounded resumable T5 backfill progress.

This is fixture logic only. It does not issue SQL, execute DDL, or establish
engine, application, or production migration behavior.
"""

from dataclasses import dataclass, field
from typing import Any


Scope = tuple[str, str]
EffectKey = tuple[str, str, str]


class FenceError(RuntimeError):
    """The supplied inventory or current migration fence is not trustworthy."""


class Interrupted(RuntimeError):
    """Synthetic process interruption at a named batch boundary."""


@dataclass(frozen=True)
class SourceRow:
    guild: str
    board: str
    source_key: str
    value: Any

    @property
    def scope(self) -> Scope:
        return (self.guild, self.board)

    @property
    def effect_key(self) -> EffectKey:
        return (self.guild, self.board, self.source_key)


@dataclass
class BackfillState:
    generation: str
    migration_digest: str
    owner_epoch: int
    scopes: tuple[Scope, ...]
    receipts: dict[tuple[str, str, str], str] = field(default_factory=dict)
    effects: dict[EffectKey, Any] = field(default_factory=dict)
    progress: dict[Scope, int] = field(default_factory=dict)
    journal: dict[Scope, tuple[str, str, int, int]] = field(default_factory=dict)
    observation_checks: int = 0
    boundary_trace: dict[str, list[int]] = field(
        default_factory=lambda: {
            "before_batch": [], "after_batch": [], "before_journal": []
        }
    )
    _initial_fence: tuple[str, str, int] = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self._initial_fence = (self.generation, self.migration_digest, self.owner_epoch)

    @property
    def completed_scopes(self) -> tuple[Scope, ...]:
        return tuple(scope for scope in self.scopes if scope in self.journal)


def _ordered_inventory(rows: list[SourceRow], scopes: tuple[Scope, ...]) -> dict[Scope, list[SourceRow]]:
    if len(set(scopes)) != len(scopes):
        raise FenceError("duplicate scope in declared inventory")
    known_scopes = set(scopes)
    grouped: dict[Scope, list[SourceRow]] = {scope: [] for scope in scopes}
    previous: tuple[str, str, str] | None = None
    seen: set[EffectKey] = set()
    for row in rows:
        order_key = (row.guild, row.board, row.source_key)
        if row.scope not in known_scopes:
            raise FenceError("source row has an undeclared scope")
        if previous is not None and order_key <= previous:
            raise FenceError("source inventory is not strictly ordered")
        if row.effect_key in seen:
            raise FenceError("duplicate source identity")
        previous = order_key
        seen.add(row.effect_key)
        grouped[row.scope].append(row)
    return grouped


def run_backfill(
    state: BackfillState,
    source_rows: list[SourceRow],
    *,
    batch_size: int,
    interrupt_at: tuple[str, int] | None = None,
) -> None:
    """Apply/reconcile bounded source batches under one durable synthetic fence.

    Journal cursors are positions within each ordered scope. Existing effect rows
    are compared with source observations before any cursor advances, modeling
    recovery when a write batch committed before its journal update.
    """
    if type(batch_size) is not int or batch_size <= 0:
        raise ValueError("batch_size must be a positive integer")
    if (state.generation, state.migration_digest, state.owner_epoch) != state._initial_fence:
        raise FenceError("database generation, migration digest, or owner fence changed")

    grouped = _ordered_inventory(source_rows, state.scopes)
    expected: dict[EffectKey, Any] = {
        row.effect_key: row.value for rows in grouped.values() for row in rows
    }
    # Refuse unexpected target data and mismatched retries before changing progress.
    for key, observed in state.effects.items():
        state.observation_checks += 1
        if key not in expected or expected[key] != observed:
            raise FenceError("unexpected or mismatched observed target data")

    phase_counts = {phase: 0 for phase in state.boundary_trace}

    def boundary(phase: str) -> None:
        point = phase_counts[phase]
        phase_counts[phase] += 1
        state.boundary_trace[phase].append(point)
        if interrupt_at == (phase, point):
            raise Interrupted(f"interrupted at {phase} boundary {point}")

    fence = (state.generation, state.migration_digest, state.owner_epoch)
    for scope in state.scopes:
        rows = grouped[scope]
        cursor = state.progress.get(scope, 0)
        if type(cursor) is not int or not 0 <= cursor <= len(rows):
            raise FenceError("durable scope progress is outside the source inventory")
        journal_row = state.journal.get(scope)
        if journal_row is not None and journal_row[:3] != fence:
            raise FenceError("journal fence does not match current migration")
        if journal_row is not None and journal_row[3] != cursor:
            raise FenceError("journal cursor does not match durable scope progress")

        # If a previous attempt wrote effects but stopped before the journal
        # update, the exact same source slice is observed and verified here.
        while cursor < len(rows):
            end = min(cursor + batch_size, len(rows))
            boundary("before_batch")
            batch = rows[cursor:end]
            for row in batch:
                observed = state.effects.get(row.effect_key, row.value)
                state.observation_checks += 1
                if observed != row.value:
                    raise FenceError("batch effect differs from source observation")
                state.effects[row.effect_key] = row.value
            boundary("before_journal")
            cursor = end
            state.progress[scope] = cursor
            state.journal[scope] = (*fence, cursor)
            boundary("after_batch")

        if not rows:
            # An empty scope still receives a durable completion journal entry.
            state.progress[scope] = 0
            state.journal[scope] = (*fence, 0)
        elif state.journal.get(scope) != (*fence, len(rows)):
            raise FenceError("scope is incomplete and cannot be journaled complete")

