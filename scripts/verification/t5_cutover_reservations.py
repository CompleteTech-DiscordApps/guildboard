"""Model independent lineage reservations at T5 restore cutover.

The reservation inventory is trusted synthetic input kept separate from the
recovered board image. This module models the cutover decision only; it does
not implement allocation, durable transactions, receipts, or coverage proofs.
"""

from dataclasses import dataclass
from typing import Iterable, Mapping


Scope = tuple[str, str]
LineageKey = tuple[str, str, str]


@dataclass(frozen=True)
class Reservation:
    reservation_id: str
    guild_id: str
    board_id: str
    lineage_id: str

    @property
    def scope(self) -> Scope:
        return (self.guild_id, self.board_id)

    @property
    def lineage_key(self) -> LineageKey:
        return (self.guild_id, self.board_id, self.lineage_id)


class TrustedReservationInventory:
    """Synthetic, independent inventory of reserved and previously used IDs."""

    def __init__(
        self,
        reservations: Iterable[Reservation] = (),
        previously_used: Iterable[LineageKey] = (),
    ) -> None:
        self._reservations: dict[str, Reservation] = {}
        self._states: dict[str, str] = {}
        self._used_lineages = set(previously_used)
        for reservation in reservations:
            self.add_reservation(reservation)

    def add_reservation(self, reservation: Reservation) -> None:
        if not all((reservation.reservation_id, reservation.guild_id,
                    reservation.board_id, reservation.lineage_id)):
            raise ValueError("reservation fields must be non-empty")
        if reservation.reservation_id in self._reservations:
            raise ValueError("reservation ID must be unique")
        self._reservations[reservation.reservation_id] = reservation
        self._states[reservation.reservation_id] = "reserved"

    def withdraw(self, reservation_id: str) -> bool:
        if self._states.get(reservation_id) != "reserved":
            return False
        self._states[reservation_id] = "withdrawn"
        return True

    def is_available(self, reservation_id: str) -> bool:
        return self._states.get(reservation_id) == "reserved"

    def _matches(self, reservation_id: str, scope: Scope, lineage_id: str) -> bool:
        reservation = self._reservations.get(reservation_id)
        return bool(
            reservation
            and reservation.scope == scope
            and reservation.lineage_id == lineage_id
        )

    def lineage_was_used(self, key: LineageKey) -> bool:
        return key in self._used_lineages

    def _record_used(self, key: LineageKey) -> None:
        self._used_lineages.add(key)

    def _consume(self, reservation_id: str) -> None:
        reservation = self._reservations[reservation_id]
        self._states[reservation_id] = "consumed"
        self._used_lineages.add(reservation.lineage_key)


@dataclass(frozen=True)
class PreparedCutover:
    attempt_id: str
    guild_id: str
    board_id: str
    expected_lineage: str
    new_lineage: str
    reservation_id: str
    ready: bool
    reason: str | None = None

    @property
    def scope(self) -> Scope:
        return (self.guild_id, self.board_id)


@dataclass(frozen=True)
class CutoverResult:
    status: str
    lineage_id: str


class CutoverModel:
    """Serialize synthetic activation attempts over a recovered board image."""

    def __init__(
        self,
        inventory: TrustedReservationInventory,
        recovered_boards: Mapping[Scope, str],
    ) -> None:
        self.inventory = inventory
        self._active = dict(recovered_boards)
        for (guild_id, board_id), lineage_id in self._active.items():
            self.inventory._record_used((guild_id, board_id, lineage_id))
        self._completed: dict[tuple[str, str, str], str] = {}
        self._activation_counts: dict[Scope, int] = {}

    def active_lineage(self, guild_id: str, board_id: str) -> str | None:
        return self._active.get((guild_id, board_id))

    def activation_count(self, guild_id: str, board_id: str) -> int:
        return self._activation_counts.get((guild_id, board_id), 0)

    def prepare(
        self,
        *,
        attempt_id: str,
        guild_id: str,
        board_id: str,
        expected_lineage: str,
        new_lineage: str,
        reservation_id: str,
    ) -> PreparedCutover:
        scope = (guild_id, board_id)
        reason = None
        if self._active.get(scope) != expected_lineage:
            reason = "stale_board"
        elif not self.inventory._matches(reservation_id, scope, new_lineage):
            reason = "reservation_mismatch"
        elif self.inventory.lineage_was_used((guild_id, board_id, new_lineage)):
            reason = "lineage_previously_used"
        elif not self.inventory.is_available(reservation_id):
            reason = "reservation_unavailable"
        return PreparedCutover(
            attempt_id, guild_id, board_id, expected_lineage, new_lineage,
            reservation_id, reason is None, reason,
        )

    def activate(self, prepared: PreparedCutover) -> CutoverResult:
        key = (*prepared.scope, prepared.attempt_id)
        completed_lineage = self._completed.get(key)
        if completed_lineage is not None:
            return CutoverResult("already_activated", completed_lineage)
        if not prepared.ready:
            return CutoverResult(prepared.reason or "not_prepared", self._active.get(prepared.scope, ""))
        if self._active.get(prepared.scope) != prepared.expected_lineage:
            return CutoverResult("stale_board", self._active.get(prepared.scope, ""))
        if not self.inventory._matches(
            prepared.reservation_id, prepared.scope, prepared.new_lineage
        ) or not self.inventory.is_available(prepared.reservation_id):
            return CutoverResult("reservation_unavailable", self._active.get(prepared.scope, ""))
        lineage_key = (*prepared.scope, prepared.new_lineage)
        if self.inventory.lineage_was_used(lineage_key):
            return CutoverResult("lineage_previously_used", self._active.get(prepared.scope, ""))

        # The uninterrupted section represents the serialized cutover fence.
        self.inventory._consume(prepared.reservation_id)
        self._active[prepared.scope] = prepared.new_lineage
        self._activation_counts[prepared.scope] = self.activation_count(*prepared.scope) + 1
        self._completed[key] = prepared.new_lineage
        return CutoverResult("activated", prepared.new_lineage)

    def restart(self, guild_id: str, board_id: str) -> CutoverResult:
        """Reopen existing state without reserving or creating a lineage."""
        lineage_id = self._active.get((guild_id, board_id))
        if lineage_id is None:
            return CutoverResult("board_unavailable", "")
        return CutoverResult("restarted", lineage_id)
