"""Deterministic T0 lifecycle and stale-writer fixture.

Permission, confirmation and audit are supplied outcomes. This model does not
implement Guildboard identity, authorization, persistence or socket behavior.
"""
from dataclasses import dataclass, replace

MAX_COUNTER = (1 << 64) - 1


@dataclass(frozen=True)
class Board:
    guild: str
    board: str
    lineage: str
    lifecycle: str = "active"
    fence: int = 0
    revision: int = 0
    content: tuple[str, ...] = ()
    receipts: tuple[tuple[str, int, str], ...] = ()
    observers: tuple[str, ...] = ()
    audit: tuple[str, ...] = ()


@dataclass(frozen=True)
class PendingEdit:
    guild: str
    board: str
    lineage: str
    fence: int
    base_revision: int
    content: str


class LifecycleModel:
    def __init__(self, boards):
        self._boards = {(b.guild, b.board): b for b in boards}

    def view(self, guild, board):
        return self._boards.get((guild, board))

    def set_fence(self, guild, board, fence):
        current = self._boards[(guild, board)]
        self._boards[(guild, board)] = replace(current, fence=fence)

    def archive(self, guild, board, *, allowed, confirmed_fence, audit_ok):
        return self._transition(
            guild, board, "active", "archived", "archived", allowed, confirmed_fence, audit_ok
        )

    def reopen(self, guild, board, *, allowed, confirmed_fence, audit_ok):
        return self._transition(
            guild, board, "archived", "active", "reopened", allowed, confirmed_fence, audit_ok
        )

    def _transition(self, guild, board, required_state, target_state, event, allowed, confirmed_fence, audit_ok):
        key = (guild, board)
        current = self._boards.get(key)
        if current is None:
            return "NOT_FOUND"
        if not allowed:
            return "FORBIDDEN"
        if current.lifecycle != required_state:
            return "CONFLICT"
        if confirmed_fence != current.fence:
            return "STALE_CONFIRMATION"
        if current.fence == MAX_COUNTER:
            return "COUNTER_EXHAUSTED"
        if not audit_ok:
            return "AUDIT_UNAVAILABLE"
        # The fixture models a single atomic transition: audit, lifecycle, fence,
        # and observer effect become visible together after all supplied outcomes.
        self._boards[key] = replace(
            current,
            lifecycle=target_state,
            fence=current.fence + 1,
            observers=current.observers + (event,),
            audit=current.audit + (event,),
        )
        return "ARCHIVED" if target_state == "archived" else "REOPENED"

    def resume_edit(self, pending, *, allowed):
        key = (pending.guild, pending.board)
        current = self._boards.get(key)
        if current is None:
            return "NOT_FOUND"
        if not allowed:
            return "FORBIDDEN"
        if current.lifecycle != "active" or current.fence != pending.fence:
            return "FENCE_CHANGED"
        if current.lineage != pending.lineage:
            return "LINEAGE_CHANGED"
        if current.revision != pending.base_revision:
            return "CONFLICT"
        if current.revision == MAX_COUNTER:
            return "COUNTER_EXHAUSTED"
        revision = current.revision + 1
        receipt = (pending.lineage, revision, pending.content)
        self._boards[key] = replace(
            current,
            revision=revision,
            content=current.content + (pending.content,),
            receipts=current.receipts + (receipt,),
            observers=current.observers + ("edit",),
        )
        return "ACCEPTED"
