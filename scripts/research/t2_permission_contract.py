"""Synthetic v1 permission fixture for GB-T2.S1.

Each attempt represents one serialized commit or protected read release. The
test supplies authoritative scoped facts, resolved targets, and clock ticks.
Use this module in offline tests.
"""

from dataclasses import dataclass, replace
import re


VERSION = 1
_ACTIONS = ("read", "edit", "moderate", "configure")
_READ_FIELDS = frozenset(("version", "action", "guild", "board"))
_MUTATION_FIELDS = _READ_FIELDS | {"expected_generation", "target"}
_ID = re.compile(r"[a-z][a-z0-9-]{0,31}")
_MAX_GENERATION = (1 << 64) - 1
_ROLE_CAPABILITIES = {
    "viewer": ("read",),
    "writer": ("read", "edit"),
    "moderator": ("read", "moderate"),
    "administrator": ("read", "configure"),
}


@dataclass(frozen=True)
class Grant:
    actor: str
    guild: str
    board: str
    expires_at: int


@dataclass(frozen=True)
class Authority:
    """Trusted facts with defaults that withhold authority."""

    actor: str
    guild: str
    board: str
    roles: tuple[str, ...] = ()
    generation: int | None = None
    now: int | None = None
    session_live: bool = False
    session_until: int | None = None
    evidence_until: int | None = None
    member: bool = False
    visible: bool = False
    policy_known: bool = False
    write_mode: bool = False
    locked: bool = True
    denied: frozenset[str] | None = None
    grant: Grant | None = None
    object_id: str | None = None  # Readable object resolved inside this scope.
    may_edit_object: bool = False
    target_actor: str | None = None


@dataclass(frozen=True)
class Effects:
    revision: int = 0
    receipts: int = 0
    events: int = 0
    outbox: int = 0
    releases: int = 0
    control_audit: int = 0


def _valid_id(value: object) -> bool:
    return type(value) is str and _ID.fullmatch(value) is not None


def _message_error(message: dict[object, object]) -> str | None:
    if len(message) > len(_MUTATION_FIELDS) or any(
        type(key) is not str for key in message
    ):
        return "INVALID_MESSAGE"
    action = message.get("action")
    if type(action) is not str or action not in _ACTIONS:
        return "INVALID_MESSAGE"
    fields = _READ_FIELDS if action == "read" else _MUTATION_FIELDS
    if message.keys() != fields:
        return "INVALID_MESSAGE"
    version = message["version"]
    if type(version) is not int:
        return "INVALID_MESSAGE"
    if not _valid_id(message["guild"]) or not _valid_id(message["board"]):
        return "INVALID_MESSAGE"
    if action != "read":
        generation = message["expected_generation"]
        if type(generation) is not int or not 0 <= generation <= _MAX_GENERATION:
            return "INVALID_MESSAGE"
        if not _valid_id(message["target"]):
            return "INVALID_MESSAGE"
    if version != VERSION:
        return "UNSUPPORTED_VERSION"
    return None


def _has_capability(roles: tuple[str, ...], action: str) -> bool:
    return any(action in _ROLE_CAPABILITIES.get(role, ()) for role in roles)


def _has_edit_grant(authority: Authority, now: int) -> bool:
    grant = authority.grant
    return (
        grant is not None
        and grant.actor == authority.actor
        and grant.guild == authority.guild
        and grant.board == authority.board
        and now < grant.expires_at
    )


def attempt(
    message: object, authority: Authority, effects: Effects = Effects()
) -> tuple[str, Effects]:
    """Evaluate one attempt using the current snapshot and return its effects."""
    if type(message) is not dict:
        return "INVALID_MESSAGE", effects
    error = _message_error(message)
    if error is not None:
        return error, effects

    if not authority.session_live:
        return "UNAUTHENTICATED", effects
    now = authority.now
    if now is None or authority.session_until is None:
        return "DEPENDENCY_UNAVAILABLE", effects
    if now >= authority.session_until:
        return "UNAUTHENTICATED", effects

    if message["guild"] != authority.guild or message["board"] != authority.board:
        return "NOT_FOUND", effects
    denied = authority.denied
    if (
        not authority.policy_known
        or authority.generation is None
        or denied is None
        or authority.evidence_until is None
        or now >= authority.evidence_until
    ):
        return "DEPENDENCY_UNAVAILABLE", effects
    if not authority.member or not authority.visible:
        return "NOT_FOUND", effects
    if "read" in denied or not _has_capability(authority.roles, "read"):
        return "FORBIDDEN", effects

    action = message["action"]
    if action == "read":
        return "ALLOWED", replace(effects, releases=effects.releases + 1)

    if action in denied or (
        action != "edit" and not _has_capability(authority.roles, action)
    ):
        return "FORBIDDEN", effects

    target = message["target"]
    resolved_target = authority.object_id if action == "edit" else authority.target_actor
    if target != resolved_target:
        return "NOT_FOUND", effects
    if action != "edit" and target == authority.actor:
        return "FORBIDDEN", effects
    if message["expected_generation"] != authority.generation:
        return "POLICY_STALE", effects

    if action != "edit":
        return "ALLOWED", replace(effects, control_audit=effects.control_audit + 1)

    if authority.locked or not authority.write_mode or not authority.may_edit_object:
        return "FORBIDDEN", effects
    if not (_has_capability(authority.roles, action) or _has_edit_grant(authority, now)):
        return "FORBIDDEN", effects
    return "ALLOWED", replace(
        effects,
        revision=effects.revision + 1,
        receipts=effects.receipts + 1,
        events=effects.events + 1,
        outbox=effects.outbox + 1,
    )
