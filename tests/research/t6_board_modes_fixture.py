"""Pure board-mode specification fixture with a simulated server boundary.

State and Access are trusted, already scoped inputs. The command is a decoded
fixture value. Each call is one serial step, with no I/O or runtime adapters.
"""

from dataclasses import dataclass, replace


MODES = ("moderated", "open", "locked", "request-to-draw")
CONTROLLERS = ("moderator", "administrator")
ROLES = ("viewer", "writer", *CONTROLLERS)
MAX_COUNTER = 2**64 - 1
COMMAND_FIELDS = {
    "version",
    "guild_id",
    "board_id",
    "expected_revision",
    "expected_policy_generation",
    "mode",
    "presenter_id",
}


@dataclass(frozen=True)
class Scope:
    guild_id: str
    board_id: str


@dataclass(frozen=True)
class State:
    scope: Scope
    mode: str = "moderated"
    revision: int = 0
    policy_generation: int = 0
    mode_epoch: int = 0
    presenter_id: str | None = None


@dataclass(frozen=True)
class Access:
    scope: Scope
    actor_id: str
    role: str
    policy_generation: int
    session_valid: bool = False
    read_allowed: bool = False
    edit_allowed: bool = False
    control_allowed: bool = False
    grant_epoch: int | None = None
    eligible_presenter_id: str | None = None


def _valid_id(value: object) -> bool:
    return (
        type(value) is str
        and 1 <= len(value) <= 64
        and value.isascii()
        and all(character.isalnum() or character in "-_" for character in value)
    )


def _valid_counter(value: object) -> bool:
    return type(value) is int and 0 <= value <= MAX_COUNTER


def _matches_counter(value: object, expected: int) -> bool:
    return _valid_counter(value) and value == expected


def _has_scoped_read(state: State, access: Access) -> bool:
    return access.read_allowed is True and access.scope == state.scope


def _has_current_read(state: State, access: Access) -> bool:
    return (
        access.session_valid is True
        and _has_scoped_read(state, access)
        and _matches_counter(access.policy_generation, state.policy_generation)
    )


def transition(state: State, access: Access, command: object) -> tuple[State, str]:
    """Check and replace the desired mode and presenter at one serial step."""
    if access.session_valid is not True:
        return state, "UNAUTHENTICATED"
    if not _has_scoped_read(state, access):
        return state, "NOT_FOUND"
    if (
        type(command) is not dict
        or len(command) != len(COMMAND_FIELDS)
        or any(type(key) is not str for key in command)
        or command.keys() != COMMAND_FIELDS
    ):
        return state, "INVALID_MESSAGE"

    version = command["version"]
    guild_id = command["guild_id"]
    board_id = command["board_id"]
    expected_revision = command["expected_revision"]
    expected_policy_generation = command["expected_policy_generation"]
    mode = command["mode"]
    presenter_id = command["presenter_id"]
    if not (
        type(version) is int
        and _valid_id(guild_id)
        and _valid_id(board_id)
        and _valid_counter(expected_revision)
        and _valid_counter(expected_policy_generation)
        and type(mode) is str
        and mode in MODES
        and (presenter_id is None or _valid_id(presenter_id))
    ):
        return state, "INVALID_MESSAGE"
    if version != 1:
        return state, "UNSUPPORTED_VERSION"
    if Scope(guild_id, board_id) != state.scope:
        return state, "NOT_FOUND"
    if access.role not in CONTROLLERS or access.control_allowed is not True:
        return state, "FORBIDDEN"
    if (
        not _matches_counter(access.policy_generation, state.policy_generation)
        or expected_policy_generation != state.policy_generation
    ):
        return state, "POLICY_STALE"
    if expected_revision != state.revision:
        return state, "CONFLICT"
    if presenter_id is not None and presenter_id != access.eligible_presenter_id:
        return state, "FORBIDDEN"
    if MAX_COUNTER in (state.revision, state.policy_generation):
        return state, "DEPENDENCY_UNAVAILABLE"

    revision = state.revision + 1
    return replace(
        state,
        mode=mode,
        revision=revision,
        policy_generation=state.policy_generation + 1,
        mode_epoch=revision if mode != state.mode else state.mode_epoch,
        presenter_id=presenter_id,
    ), "OK"


def can_edit(
    state: State,
    access: Access,
    expected_revision: int,
    expected_policy_generation: int,
) -> bool:
    """Apply the mode matrix to fresh, scoped T2 edit and grant decisions."""
    if not (
        _has_current_read(state, access)
        and _matches_counter(expected_revision, state.revision)
        and _matches_counter(expected_policy_generation, state.policy_generation)
        and access.edit_allowed is True
    ):
        return False
    if state.mode == "open":
        return access.role == "writer" or access.role in CONTROLLERS
    if state.mode == "moderated":
        return access.role in CONTROLLERS
    if state.mode == "request-to-draw":
        return access.role in CONTROLLERS or (
            access.role in ("viewer", "writer")
            and _matches_counter(access.grant_epoch, state.mode_epoch)
        )
    return False


def can_publish_viewport(state: State, access: Access, epoch: int) -> bool:
    """Check presenter authority before separate viewport and sequence checks."""
    return (
        _has_current_read(state, access)
        and access.role in ROLES
        and state.presenter_id is not None
        and access.actor_id == state.presenter_id
        and _matches_counter(epoch, state.revision)
    )
