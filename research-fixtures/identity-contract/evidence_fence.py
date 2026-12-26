"""ADR 0100 fence fixture for one guild, static channel rules and a fake clock.

Each refresh represents one ordered publication of synthetic source reads. The
fixture uses distinct request-start ticks as source versions. It models the
inputs common to session and signed interaction decisions at commit and release.
"""

from dataclasses import dataclass

from model import MEMBERSHIP_MAX_AGE_SECONDS


@dataclass(frozen=True)
class Evidence:
    member: str
    channel: str
    roles_version: int
    owner_version: int


class EvidenceFence:
    def __init__(self, view_roles: dict[str, frozenset[str]]):
        self.view_roles = view_roles
        self.owner: tuple[int, str] | None = None
        self.roles: dict[str, tuple[int, frozenset[str]]] = {}
        self.removed_owners: set[str] = set()
        self.removed_roles: dict[str, set[str]] = {}

    def refresh(
        self,
        member: str,
        channel: str,
        *,
        roles: tuple[int, frozenset[str]] | None = None,
        owner: tuple[int, str] | None = None,
    ) -> Evidence | None:
        if owner is not None:
            self._publish_owner(*owner)
        if roles is not None:
            self._publish_roles(member, *roles)
        if self.owner is None or member not in self.roles:
            return None
        return Evidence(member, channel, self.roles[member][0], self.owner[0])

    def _publish_owner(self, started_at: int, owner: str) -> None:
        if self.owner is not None:
            previous_start, previous_owner = self.owner
            if started_at <= previous_start:
                return
            if owner != previous_owner:
                self.removed_owners.add(previous_owner)
        self.owner = (started_at, owner)

    def _publish_roles(self, member: str, started_at: int, roles: frozenset[str]) -> None:
        previous_start, previous_roles = self.roles.get(member, (-1, frozenset()))
        if started_at <= previous_start:
            return
        removed = self.removed_roles.setdefault(member, set())
        removed.update(previous_roles - roles)
        self.roles[member] = (started_at, roles - removed)

    def allows(self, evidence: Evidence | None, now: int) -> bool:
        if evidence is None or self.owner is None:
            return False
        roles_version, roles = self.roles[evidence.member]
        owner_version, owner = self.owner
        if (roles_version, owner_version) != (evidence.roles_version, evidence.owner_version):
            return False
        oldest_read = min(roles_version, owner_version)
        if now < max(roles_version, owner_version) or now - oldest_read >= MEMBERSHIP_MAX_AGE_SECONDS:
            return False
        if evidence.member == owner and owner not in self.removed_owners:
            return True
        return bool(roles & self.view_roles[evidence.channel])
