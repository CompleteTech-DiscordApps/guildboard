"""Synthetic concurrent headroom ledger for the T5 reservation specification.

This model has no service, database, file, or deployment integration. Amounts are
abstract integer units so fixtures can exercise atomic admission deterministically.
"""

from dataclasses import dataclass
from typing import Mapping


@dataclass(frozen=True)
class ReservationRequest:
    identity: str
    guild: str
    board: str
    kind: str
    amount: int


@dataclass(frozen=True)
class Admission:
    admitted: bool
    reason: str
    remaining_board: int | None = None
    remaining_guild: int | None = None
    remaining_storage: int | None = None


class ReservationLedger:
    """Reserve upload and snapshot headroom atomically at board/guild/storage."""

    KINDS = frozenset({"upload", "snapshot"})

    def __init__(
        self,
        board_limits: Mapping[str, int],
        guild_limits: Mapping[str, int],
        storage_limit: int,
        recovery_reserve: int,
    ) -> None:
        self._validate_limits(board_limits, "board")
        self._validate_limits(guild_limits, "guild")
        self._validate_amount(storage_limit, "storage bound")
        self._validate_amount(recovery_reserve, "recovery reserve", allow_zero=True)
        if recovery_reserve >= storage_limit:
            raise ValueError("recovery reserve must be below storage bound")
        self._board_limits = dict(board_limits)
        self._guild_limits = dict(guild_limits)
        self._storage_limit = storage_limit
        self._recovery_reserve = recovery_reserve
        self._board_used: dict[str, int] = {key: 0 for key in board_limits}
        self._guild_used: dict[str, int] = {key: 0 for key in guild_limits}
        self._storage_used = 0
        self._reservations: dict[str, ReservationRequest] = {}

    @staticmethod
    def _validate_amount(value: int, label: str, allow_zero: bool = False) -> None:
        if isinstance(value, bool) or not isinstance(value, int) or value < (0 if allow_zero else 1):
            raise ValueError(f"{label} must be a {'non-negative' if allow_zero else 'positive'} integer")

    @classmethod
    def _validate_limits(cls, values: Mapping[str, int], label: str) -> None:
        if not values:
            raise ValueError(f"at least one {label} bound is required")
        for key, amount in values.items():
            if not isinstance(key, str) or not key:
                raise ValueError(f"{label} bound key must be non-empty")
            cls._validate_amount(amount, f"{label} bound")

    def reserve(self, request: ReservationRequest) -> Admission:
        """Admit in call order, changing all three counters or none."""
        if not isinstance(request, ReservationRequest):
            return Admission(False, "invalid request")
        if not request.identity or not request.guild or not request.board:
            return Admission(False, "missing reservation scope")
        if request.kind not in self.KINDS:
            return Admission(False, "unsupported reservation kind")
        if isinstance(request.amount, bool) or not isinstance(request.amount, int) or request.amount <= 0:
            return Admission(False, "invalid reservation amount")
        if request.identity in self._reservations:
            return Admission(False, "reservation identity already exists")
        if request.board not in self._board_limits:
            return Admission(False, "missing board bound")
        if request.guild not in self._guild_limits:
            return Admission(False, "missing guild bound")

        board_left = self._board_limits[request.board] - self._board_used[request.board]
        guild_left = self._guild_limits[request.guild] - self._guild_used[request.guild]
        storage_left = self._storage_limit - self._recovery_reserve - self._storage_used
        if request.amount > board_left:
            return Admission(False, "board ceiling", board_left, guild_left, storage_left)
        if request.amount > guild_left:
            return Admission(False, "guild ceiling", board_left, guild_left, storage_left)
        if request.amount > storage_left:
            return Admission(False, "storage ceiling or protected reserve", board_left, guild_left, storage_left)

        self._board_used[request.board] += request.amount
        self._guild_used[request.guild] += request.amount
        self._storage_used += request.amount
        self._reservations[request.identity] = request
        return Admission(
            True,
            "admitted",
            board_left - request.amount,
            guild_left - request.amount,
            storage_left - request.amount,
        )

    def release(self, identity: str) -> bool:
        """Release the exact recorded reservation; repeated cancellation is safe."""
        request = self._reservations.pop(identity, None)
        if request is None:
            return False
        self._board_used[request.board] -= request.amount
        self._guild_used[request.guild] -= request.amount
        self._storage_used -= request.amount
        return True

    def headroom(self, guild: str, board: str) -> Admission:
        """Return exact remaining capacity at each level without mutating state."""
        if board not in self._board_limits:
            return Admission(False, "missing board bound")
        if guild not in self._guild_limits:
            return Admission(False, "missing guild bound")
        return Admission(
            True,
            "headroom",
            self._board_limits[board] - self._board_used[board],
            self._guild_limits[guild] - self._guild_used[guild],
            self._storage_limit - self._recovery_reserve - self._storage_used,
        )

    @property
    def reservation_count(self) -> int:
        return len(self._reservations)
