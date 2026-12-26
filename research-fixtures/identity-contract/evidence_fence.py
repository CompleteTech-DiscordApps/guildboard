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
        self.owner_version = 0
        self.roles: dict[str, Observation[frozenset[str]]] = {}
        self.role_history: dict[str, list[Observation[frozenset[str]]]] = {}
        self.role_versions: dict[str, int] = {}
        self.removed_owners: set[str] = set()
        self.removed_roles: dict[str, set[str]] = {}
        self.disputed_roles: dict[str, set[str]] = {}
        self.owner_conflict = False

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
        return Evidence(member, channel, self.role_versions[member], self.owner_version)

    def _publish_owner(
        self, started_at: int, owner: str, completed_at: int | None, order_verified: bool
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        previous = self.ownership
        previous_owner = self.owner
        differs = owner != previous_owner
        if previous is None or started_at > previous.started_at or order_verified:
            self.ownership = Observation(started_at, completed_at, owner)
            self.owner_version += 1
        elif differs:
            # A delayed disagreement fences owner access without replacing the newer read.
            self.owner_version += 1

        if previous_owner is None or order_verified:
            if previous_owner is not None and differs:
                self.removed_owners.add(previous_owner)
                self.removed_owners.discard(owner)
            self.owner = owner
            self.owner_conflict = False
        elif differs:
            self.owner_conflict = True

    def _publish_roles(
        self, member: str, started_at: int, roles: frozenset[str], completed_at: int | None
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        current = self.roles.get(member)
        history = self.role_history.setdefault(member, [])
        disputed = self.disputed_roles.setdefault(member, set())
        removed = self.removed_roles.setdefault(member, set())
        previous_disputed_count = len(disputed)
        # A long-running request can overlap more than the last published reply.
        for observation in reversed(history):
            if observation.completed_at < started_at:
                break
            disputed.update(observation.value.symmetric_difference(roles) - removed)
        reply = Observation(started_at, completed_at, roles)
        history.append(reply)
        if current is not None and current.completed_at < started_at:
            removed.update(current.value - roles - disputed)

        newer = current is None or started_at > current.started_at
        if newer:
            self.roles[member] = reply
        if newer or len(disputed) != previous_disputed_count:
            self.role_versions[member] = self.role_versions.get(member, 0) + 1

    def allows(self, evidence: Evidence | None, now: int) -> bool:
        if evidence is None or self.ownership is None:
            return False
        roles = self.roles[evidence.member]
        ownership = self.ownership
        if (
            evidence.roles_version != self.role_versions[evidence.member]
            or evidence.owner_version != self.owner_version
        ):
            return False
        oldest_read = min(roles.started_at, ownership.started_at)
        if (
            now < max(roles.completed_at, ownership.completed_at)
            or now - oldest_read >= MEMBERSHIP_MAX_AGE_SECONDS
        ):
            return False
        if evidence.member == self.owner and not self.owner_conflict:
            return True
        effective_roles = (
            roles.value
            - self.removed_roles.get(evidence.member, set())
            - self.disputed_roles.get(evidence.member, set())
        )
        return bool(effective_roles & self.view_roles[evidence.channel])
