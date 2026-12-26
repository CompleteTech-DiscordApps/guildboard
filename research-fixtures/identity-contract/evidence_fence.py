"""ADR 0100 fence fixture for one guild, static channel rules and a fake clock.

Refreshes publish synthetic replies in completion order. Request intervals model
overlap; publication versions fence cached evidence independently of the clock.
The same check models session and signed interaction decisions at commit and
release. An explicitly verified owner reply stands for synthetic provider proof
that orders it after the accepted ownership, any conflicts and any removal of
the candidate owner. A verified role reply orders the complete role set after
all earlier published observations for that member, including absences and
disputes. Neither proof source is established for Discord.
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
    owner_version: int | None  # None explicitly excludes the owner override.


class EvidenceFence:
    def __init__(self, view_roles: dict[str, frozenset[str]]):
        self.view_roles = view_roles
        self.owner: str | None = None
        self.ownership: Observation[str] | None = None
        self.owner_history: list[Observation[str]] = []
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
        roles_order_verified: bool = False,
        roles_only: bool = False,
    ) -> Evidence | None:
        if owner is not None:
            self._publish_owner(*owner, completed_at, owner_order_verified)
        if roles is not None:
            self._publish_roles(member, *roles, completed_at, roles_order_verified)
        if member not in self.roles or (not roles_only and self.ownership is None):
            return None
        owner_version = None if roles_only else self.owner_version
        return Evidence(member, channel, self.role_versions[member], owner_version)

    def _publish_owner(
        self, started_at: int, owner: str, completed_at: int | None, order_verified: bool
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        previous = self.ownership
        previous_owner = self.owner
        differs = owner != previous_owner
        reply = Observation(started_at, completed_at, owner)
        conflict = differs
        if not order_verified and not differs:
            # A matching reply can span a transfer or a previously resolved dispute.
            for observation in reversed(self.owner_history):
                if observation.completed_at < started_at:
                    break
                if observation.value != owner:
                    conflict = True
                    break
        self.owner_history.append(reply)

        # Proof overrides local request order only for a transfer or conflict.
        resolves = order_verified and (differs or self.owner_conflict)
        if previous is not None and not resolves:
            if conflict:
                # Invalidate dependent evidence without refreshing the accepted read.
                self.owner_conflict = True
                self.owner_version += 1
                return
            if self.owner_conflict or started_at <= previous.started_at:
                return

        if previous_owner is not None and differs:
            self.removed_owners.add(previous_owner)
            self.removed_owners.discard(owner)
        self.ownership = reply
        self.owner_version += 1
        self.owner = owner
        self.owner_conflict = False

    def _publish_roles(
        self,
        member: str,
        started_at: int,
        roles: frozenset[str],
        completed_at: int | None,
        order_verified: bool,
    ) -> None:
        completed_at = started_at if completed_at is None else completed_at
        current = self.roles.get(member)
        history = self.role_history.setdefault(member, [])
        disputed = self.disputed_roles.setdefault(member, set())
        removed = self.removed_roles.setdefault(member, set())
        previous_disputed_count = len(disputed)
        # A delayed proof that changes no authority cannot replace a fresher read.
        resolves = order_verified and (
            current is None or roles != current.value or bool(disputed) or not removed.isdisjoint(roles)
        )
        if order_verified:
            removed.difference_update(roles)
            disputed.clear()
        else:
            # A long-running request can overlap more than the last published reply.
            for observation in reversed(history):
                if observation.completed_at < started_at:
                    break
                disputed.update(observation.value.symmetric_difference(roles) - removed)
            if current is not None:
                # Even the first complete role set observes every omitted role absent.
                disputed.update(roles - current.value - removed)

        reply = Observation(started_at, completed_at, roles)
        history.append(reply)
        if current is not None and (order_verified or current.completed_at < started_at):
            removed.update(current.value - roles - disputed)

        newer = current is None or started_at > current.started_at
        if newer or resolves:
            self.roles[member] = reply
        if newer or resolves or len(disputed) != previous_disputed_count:
            self.role_versions[member] = self.role_versions.get(member, 0) + 1

    def allows(self, evidence: Evidence | None, now: int) -> bool:
        if evidence is None or evidence.roles_version != self.role_versions[evidence.member]:
            return False
        roles = self.roles[evidence.member]
        if not self._fresh(roles, now):
            return False
        if evidence.owner_version is not None:
            if (
                evidence.owner_version != self.owner_version
                or self.ownership is None
                or not self._fresh(self.ownership, now)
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

    @staticmethod
    def _fresh(observation: Observation[Value], now: int) -> bool:
        return observation.completed_at <= now < observation.started_at + MEMBERSHIP_MAX_AGE_SECONDS
