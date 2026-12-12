"""Single-session GB-T1.S1 model with inert records and a synthetic clock.

Each call models one atomic decision on the supplied state. The caller supplies
mocked server evidence and carries the returned state into the next decision.
"""

from dataclasses import dataclass, replace
import re


MAX_UINT64 = (1 << 64) - 1
SESSION_LIFETIME_SECONDS = 120
MEMBERSHIP_MAX_AGE_SECONDS = 30

OK = "OK"
INVALID_MESSAGE = "INVALID_MESSAGE"
UNSUPPORTED_VERSION = "UNSUPPORTED_VERSION"
UNAUTHENTICATED = "UNAUTHENTICATED"
NOT_FOUND = "NOT_FOUND"
FORBIDDEN = "FORBIDDEN"
DEPENDENCY_UNAVAILABLE = "DEPENDENCY_UNAVAILABLE"

_EXCHANGE_FIELDS = {"version", "transaction_id", "binding", "guild_id", "channel_id"}
_ACCESS_FIELDS = {"version", "session_id", "generation", "guild_id", "channel_id"}
_REFERENCE = re.compile(r"[a-zA-Z0-9_-]{1,64}")
_DISCORD_ID = re.compile(r"[1-9][0-9]{0,19}")


@dataclass(frozen=True)
class Transaction:
    transaction_id: str
    binding: str
    guild_id: str
    channel_id: str
    expires_at: int


@dataclass(frozen=True)
class ExchangeEvidence:
    transaction_id: str
    binding: str
    user_id: str


@dataclass(frozen=True)
class Membership:
    user_id: str
    guild_id: str
    channel_id: str
    role_ids: tuple[str, ...]
    checked_at: int
    version: int
    allowed: bool = True


@dataclass(frozen=True)
class Session:
    session_id: str
    generation: int
    user_id: str
    guild_id: str
    channel_id: str
    expires_at: int
    membership: Membership


@dataclass(frozen=True)
class State:
    transaction: Transaction | None
    session: Session | None = None
    generation: int = 0


def _is_reference(value: object) -> bool:
    return type(value) is str and _REFERENCE.fullmatch(value) is not None


def _is_discord_id(value: object) -> bool:
    return (
        type(value) is str
        and _DISCORD_ID.fullmatch(value) is not None
        and int(value) <= MAX_UINT64
    )


def _is_generation(value: object) -> bool:
    return type(value) is int and 0 < value <= MAX_UINT64


def _has_time(now: object) -> bool:
    return type(now) is int and now >= 0


def _request_status(request: object, fields: set[str]) -> str:
    if type(request) is not dict or request.keys() != fields:
        return INVALID_MESSAGE
    if type(request["version"]) is not int:
        return INVALID_MESSAGE
    if request["version"] != 1:
        return UNSUPPORTED_VERSION
    if not (_is_discord_id(request["guild_id"]) and _is_discord_id(request["channel_id"])):
        return INVALID_MESSAGE
    return OK


def _membership_status(
    membership: Membership | None, subject: tuple[str, str, str], now: int
) -> str:
    if not isinstance(membership, Membership):
        return DEPENDENCY_UNAVAILABLE
    if (membership.user_id, membership.guild_id, membership.channel_id) != subject:
        return NOT_FOUND
    if (
        not _has_time(membership.checked_at)
        or not 0 <= now - membership.checked_at < MEMBERSHIP_MAX_AGE_SECONDS
        or not _is_generation(membership.version)
        or type(membership.allowed) is not bool
        or type(membership.role_ids) is not tuple
        or not all(_is_discord_id(role_id) for role_id in membership.role_ids)
    ):
        return DEPENDENCY_UNAVAILABLE
    return OK


def _live_session(
    state: State, request: object, now: int | None
) -> tuple[str, Session | None]:
    status = _request_status(request, _ACCESS_FIELDS)
    if status != OK:
        return status, None
    if not (_is_reference(request["session_id"]) and _is_generation(request["generation"])):
        return INVALID_MESSAGE, None
    if not _has_time(now):
        return DEPENDENCY_UNAVAILABLE, None
    session = state.session
    if (
        session is None
        or now >= session.expires_at
        or request["session_id"] != session.session_id
        or request["generation"] != session.generation
    ):
        return UNAUTHENTICATED, None
    if (request["guild_id"], request["channel_id"]) != (session.guild_id, session.channel_id):
        return NOT_FOUND, None
    return OK, session


def _new_session(generation: int, membership: Membership, expires_at: int) -> Session:
    return Session(
        session_id=f"session-{generation}",
        generation=generation,
        user_id=membership.user_id,
        guild_id=membership.guild_id,
        channel_id=membership.channel_id,
        expires_at=expires_at,
        membership=membership,
    )


def _retire_session(state: State) -> State:
    return replace(state, session=None, generation=min(state.generation + 1, MAX_UINT64))


def exchange(
    state: State,
    request: object,
    evidence: ExchangeEvidence | None,
    membership: Membership | None,
    now: int | None,
) -> tuple[str, State]:
    status = _request_status(request, _EXCHANGE_FIELDS)
    if status != OK:
        return status, state
    if not (_is_reference(request["transaction_id"]) and _is_reference(request["binding"])):
        return INVALID_MESSAGE, state
    if not _has_time(now):
        return DEPENDENCY_UNAVAILABLE, state
    transaction = state.transaction
    if (
        transaction is None
        or now >= transaction.expires_at
        or request["transaction_id"] != transaction.transaction_id
        or request["binding"] != transaction.binding
    ):
        return UNAUTHENTICATED, state
    if (request["guild_id"], request["channel_id"]) != (transaction.guild_id, transaction.channel_id):
        return NOT_FOUND, state
    if not isinstance(evidence, ExchangeEvidence) or not _is_discord_id(evidence.user_id):
        return DEPENDENCY_UNAVAILABLE, state
    if (evidence.transaction_id, evidence.binding) != (transaction.transaction_id, transaction.binding):
        return UNAUTHENTICATED, state
    status = _membership_status(membership, (evidence.user_id, transaction.guild_id, transaction.channel_id), now)
    if status != OK:
        return status, state
    if not membership.allowed:
        return NOT_FOUND, state
    if state.generation == MAX_UINT64:
        return DEPENDENCY_UNAVAILABLE, state
    generation = state.generation + 1
    session = _new_session(generation, membership, now + SESSION_LIFETIME_SECONDS)
    return OK, State(transaction=None, session=session, generation=generation)


def authorize(
    state: State, request: object, now: int | None, *, required_role_id: str | None = None
) -> str:
    status, session = _live_session(state, request, now)
    if session is None:
        return status
    membership = session.membership
    status = _membership_status(membership, (session.user_id, session.guild_id, session.channel_id), now)
    if status != OK:
        return status
    if not membership.allowed:
        return NOT_FOUND
    if required_role_id is not None and required_role_id not in membership.role_ids:
        return FORBIDDEN
    return OK


def refresh(
    state: State, request: object, membership: Membership | None, now: int | None
) -> tuple[str, State]:
    status, session = _live_session(state, request, now)
    if session is None:
        return status, state
    status = _membership_status(membership, (session.user_id, session.guild_id, session.channel_id), now)
    if status != OK:
        return status, state
    if (
        membership.version <= session.membership.version
        or membership.checked_at < session.membership.checked_at
    ):
        return DEPENDENCY_UNAVAILABLE, state
    if not membership.allowed:
        return OK, _retire_session(state)
    if state.generation == MAX_UINT64:
        return DEPENDENCY_UNAVAILABLE, _retire_session(state)
    generation = state.generation + 1
    session = _new_session(generation, membership, session.expires_at)
    return OK, replace(state, session=session, generation=generation)


def revoke(state: State, request: object, now: int | None) -> tuple[str, State]:
    status, session = _live_session(state, request, now)
    if session is None:
        return status, state
    return OK, _retire_session(state)
