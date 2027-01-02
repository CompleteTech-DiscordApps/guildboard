"""Bounded delta reduction for deterministic synthetic collaboration schedules."""

from dataclasses import dataclass
from itertools import islice
from typing import Callable, Iterable


_MAX_ACTIONS = 4096
_MAX_LINKS = 65_536


@dataclass(frozen=True)
class NamedAction:
    """One named synthetic action; payloads stay with the caller's replay closure."""

    name: str


@dataclass(frozen=True)
class ReductionResult:
    actions: tuple[NamedAction, ...]
    retained_steps: tuple[int, ...]
    seed: int
    failure_classification: str
    attempts: int
    budget_exhausted: bool
    replay_errors: int


class ReplaySetupError(RuntimeError):
    """The original schedule could not be replayed to establish a failure."""


def _validated_actions(actions: Iterable[NamedAction]) -> tuple[NamedAction, ...]:
    if isinstance(actions, (str, bytes)):
        raise ValueError("actions must be a sequence of NamedAction values")
    try:
        result = tuple(islice(actions, _MAX_ACTIONS + 1))
    except TypeError as error:
        raise ValueError("actions must be a sequence of NamedAction values") from error
    if len(result) > _MAX_ACTIONS:
        raise ValueError(f"schedule exceeds {_MAX_ACTIONS} actions")
    if any(not isinstance(action, NamedAction) for action in result):
        raise ValueError("every action must be a NamedAction")
    names = [action.name for action in result]
    if any(not isinstance(name, str) or not name.strip() for name in names):
        raise ValueError("action names must be nonempty strings")
    if len(set(names)) != len(names):
        raise ValueError("action names must be unique")
    return result


def _validated_dependencies(
    prerequisites: Iterable[tuple[str, str]], names: set[str]
) -> dict[str, set[str]]:
    dependencies = {name: set() for name in names}
    try:
        links = tuple(islice(prerequisites, _MAX_LINKS + 1))
    except TypeError as error:
        raise ValueError("prerequisites must be name pairs") from error
    if len(links) > _MAX_LINKS:
        raise ValueError(f"schedule exceeds {_MAX_LINKS} prerequisite links")
    for link in links:
        if not isinstance(link, (tuple, list)) or len(link) != 2:
            raise ValueError("each prerequisite must be (action, prerequisite)")
        action, prerequisite = link
        if (not isinstance(action, str) or not isinstance(prerequisite, str)
                or action not in names or prerequisite not in names):
            raise ValueError("prerequisite links must name known actions")
        if action == prerequisite:
            raise ValueError("an action cannot depend on itself")
        if prerequisite in dependencies[action]:
            raise ValueError("duplicate prerequisite link")
        dependencies[action].add(prerequisite)

    # A stable topological walk rejects cycles before any replay side effect.
    remaining = {name: len(required) for name, required in dependencies.items()}
    dependents = {name: [] for name in names}
    for child, required in dependencies.items():
        for prerequisite in required:
            dependents[prerequisite].append(child)
    ready = [name for name in names if remaining[name] == 0]
    visited = 0
    cursor = 0
    while cursor < len(ready):
        name = ready[cursor]
        cursor += 1
        visited += 1
        for child in dependents[name]:
            remaining[child] -= 1
            if remaining[child] == 0:
                ready.append(child)
    if visited != len(names):
        raise ValueError("prerequisite links contain a cycle")
    return dependencies


def _classify(value: object) -> str | None:
    if value is None:
        return None
    if isinstance(value, str) and value:
        return value
    raise ValueError("replay must return a nonempty failure classification or None")


def _dependent_closure(removed: set[str], dependencies: dict[str, set[str]]) -> set[str]:
    closure = set(removed)
    changed = True
    while changed:
        changed = False
        for name, required in dependencies.items():
            if name not in closure and required.intersection(closure):
                closure.add(name)
                changed = True
    return closure


def reduce_schedule(
    actions: Iterable[NamedAction],
    prerequisites: Iterable[tuple[str, str]],
    replay: Callable[[tuple[NamedAction, ...], int], str | None],
    *,
    seed: int,
    max_attempts: int,
) -> ReductionResult:
    """Try deterministic chunk removals while preserving the original failure.

    The initial replay counts toward ``max_attempts``. Candidate replay errors
    count as attempts and cannot reproduce a failure. Only one replay is active
    at a time, and every call receives the same seed and an immutable sequence.
    ``retained_steps`` are one-based positions in the original schedule.
    """
    original = _validated_actions(actions)
    if not callable(replay):
        raise ValueError("replay must be callable")
    if type(seed) is not int or not 0 <= seed <= 2**64 - 1:
        raise ValueError("seed must be an integer in [0, 2**64 - 1]")
    if type(max_attempts) is not int or not 1 <= max_attempts <= 100_000:
        raise ValueError("max_attempts must be an integer in [1, 100000]")
    original_names = tuple(action.name for action in original)
    name_set = set(original_names)
    dependencies = _validated_dependencies(prerequisites, name_set)
    original_position = {name: index + 1 for index, name in enumerate(original_names)}

    attempts = 1
    try:
        failure = _classify(replay(original, seed))
    except Exception as error:
        raise ReplaySetupError("original schedule replay failed") from error
    if failure is None:
        raise ReplaySetupError("original schedule did not reproduce a failure")

    current = original
    replay_errors = 0
    budget_exhausted = False
    granularity = 2

    while current:
        current_names = tuple(action.name for action in current)
        count = len(current_names)
        chunk_size = (count + granularity - 1) // granularity
        reduced = False
        for start in range(0, count, chunk_size):
            chunk_names = set(current_names[start:start + chunk_size])
            removal = _dependent_closure(chunk_names, dependencies)
            candidate = tuple(action for action in current if action.name not in removal)
            if len(candidate) == len(current):
                continue
            if attempts >= max_attempts:
                budget_exhausted = True
                break
            attempts += 1
            try:
                candidate_failure = _classify(replay(candidate, seed))
            except Exception:
                replay_errors += 1
                continue
            if candidate_failure == failure:
                current = candidate
                granularity = max(2, granularity - 1)
                reduced = True
                break
        if budget_exhausted:
            break
        if reduced:
            continue
        if granularity >= count:
            break
        granularity = min(count, granularity * 2)

    return ReductionResult(
        actions=current,
        retained_steps=tuple(original_position[action.name] for action in current),
        seed=seed,
        failure_classification=failure,
        attempts=attempts,
        budget_exhausted=budget_exhausted,
        replay_errors=replay_errors,
    )
