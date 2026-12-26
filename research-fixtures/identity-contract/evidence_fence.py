"""ADR 0100 fence fixture for one guild, static channel rules and a fake clock.

Refreshes publish synthetic replies in completion order. Request intervals model
overlap; publication versions fence cached evidence independently of the clock.
The same check models session and signed interaction decisions at commit and
release. An explicitly verified owner reply stands for synthetic provider proof
that orders it after the accepted ownership, any conflicts and any removal of
the candidate owner. No Discord proof source or role regrant path is modeled.
"""

from dataclasses import dataclass
from typing import Generic, TypeVar

from model import MEMBERSHIP_MAX_AGE_SECONDS


Value = TypeVar("Value")


@dataclass(frozen=True)
class Observation(Generic[Value]):
    version: int
    started_at: int
    completed_at: int
    value: Value


@dataclass(frozen=True)
class Evidence:
    member: str
    channel: str
    roles_version: int
    owner_version: int


class EvidenceFence:
    def __init__(self, view_roles: dict[str, frozenset[str]]):
        self.view_roles = view_roles
        self.owner: str | None = None
        self.ownership: Observation[str] | None = None
        self.roles: dict[str, list[Observation[frozenset[str]]]] = {}
        self.removed_owners: set[str] = set()
        self.removed_roles: dict[str, set[str]] = {}
        self.disputed_roles: dict[str, set[str]] = {}
        self.former_owner_seen_at: int | None = None
        self.unrecorded_owner_conflict = False

    def refresh(
        self,
        member: str,
        channel: str,
        *,
        roles: tuple[int, frozenset[str]] | None = None,
        owner: tuple[int, str] | None = None,
        completed_at: int | None = None,
        owner_order_verified: bool = False,
    ) -> Evidence | None:
        if owner is not None:
            self._publish_owner(*owner, completed_at, owner_order_verified)
        if roles is not None:
            self._publish_roles(member, *roles, completed_at)
        if self.ownership is None or member not in self.roles:
            return None
        return Evidence(member, channel, self.roles[member][-1].version, self.ownership.version)

    def _publish_owner(
        self, started_at: int, owner: str, completed_at: int | None, order_verified: bool
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        previous = self.ownership
        version = 1 if previous is None else previous.version + 1
        self.ownership = Observation(version, started_at, completed_at, owner)

        if self.owner is None or order_verified:
            if self.owner is not None and owner != self.owner:
                self.removed_owners.add(self.owner)
                self.removed_owners.discard(owner)
            self.owner = owner
            self.former_owner_seen_at = None
            self.unrecorded_owner_conflict = False
        elif owner != self.owner:
            if owner in self.removed_owners:
                self.former_owner_seen_at = completed_at
            else:
                self.unrecorded_owner_conflict = True
        elif self.former_owner_seen_at is not None and started_at > self.former_owner_seen_at:
            self.former_owner_seen_at = None

    def _publish_roles(
        self, member: str, started_at: int, roles: frozenset[str], completed_at: int | None
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        history = self.roles.setdefault(member, [])
        disputed = self.disputed_roles.setdefault(member, set())
        removed = self.removed_roles.setdefault(member, set())
        # A long-running request can overlap more than the last published reply.
        for observation in reversed(history):
            if observation.completed_at < started_at:
                break
            disputed.update(observation.value.symmetric_difference(roles) - removed)
        if history and history[-1].completed_at < started_at:
            removed.update(history[-1].value - roles - disputed)
        history.append(Observation(len(history) + 1, started_at, completed_at, roles))

    def allows(self, evidence: Evidence | None, now: int) -> bool:
        if evidence is None or self.ownership is None:
            return False
        roles = self.roles[evidence.member][-1]
        ownership = self.ownership
        if (roles.version, ownership.version) != (evidence.roles_version, evidence.owner_version):
            return False
        oldest_read = min(roles.started_at, ownership.started_at)
        if (
            now < max(roles.completed_at, ownership.completed_at)
            or now - oldest_read >= MEMBERSHIP_MAX_AGE_SECONDS
        ):
            return False
        if (
            evidence.member == self.owner
            and self.former_owner_seen_at is None
            and not self.unrecorded_owner_conflict
        ):
            return True
        effective_roles = (
            roles.value
            - self.removed_roles.get(evidence.member, set())
            - self.disputed_roles.get(evidence.member, set())
        )
        return bool(effective_roles & self.view_roles[evidence.channel])
