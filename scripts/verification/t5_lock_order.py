"""Check caller-supplied synthetic transaction lock traces against GB-T5.S1 §3.

This checker validates trace ordering and protection observations only. It does
not model SQL behavior, isolation, deadlock detection, or engine guarantees.
"""

from dataclasses import dataclass
from typing import Iterable, Literal


ResourceKind = Literal["guild_capacity", "board_policy", "object"]
Action = Literal["acquire", "release", "commit", "rollback"]


@dataclass(frozen=True)
class Resource:
    """One lock identity, keyed only by a caller-supplied canonical byte key."""

    kind: ResourceKind
    canonical_key: bytes


@dataclass(frozen=True)
class Attempt:
    """Declared locks for one attempt; retry_of links to a rolled-back attempt."""

    position: int
    needs: tuple[Resource, ...]
    retry_of: int | None = None


@dataclass(frozen=True)
class Observation:
    position: int
    attempt: int
    action: Action
    resource: Resource | None = None


@dataclass(frozen=True)
class Finding:
    attempt: int
    position: int
    reason: str


def _sorted_findings(findings: Iterable[Finding]) -> list[Finding]:
    return sorted(set(findings), key=lambda item: (item.position, item.attempt, item.reason))


def _rank(resource: Resource) -> tuple[int, bytes]:
    ranks = {"guild_capacity": 0, "board_policy": 1, "object": 2}
    return ranks[resource.kind], resource.canonical_key


def check_trace(
    attempts: Iterable[Attempt], observations: Iterable[Observation]
) -> list[Finding]:
    """Return position-only findings for lock-order and commit protection faults.

    A retry starts with an empty lock set even if an earlier attempt acquired
    the same lock. `retry_of` lets a missing retry acquisition be identified as
    rolled-back lock reuse at the retry's commit position.
    """
    attempt_list = list(attempts)
    observation_list = list(observations)
    by_position = {attempt.position: attempt for attempt in attempt_list}
    findings: list[Finding] = []

    if len(by_position) != len(attempt_list):
        return [Finding(-1, -1, "invalid_trace")]
    if any(type(attempt.position) is not int or attempt.position < 0 for attempt in attempt_list):
        return [Finding(-1, -1, "invalid_trace")]

    for attempt in attempt_list:
        valid_resources = all(
            type(item) is Resource and item.kind in ("guild_capacity", "board_policy", "object")
            and type(item.canonical_key) is bytes and bool(item.canonical_key)
            for item in attempt.needs
        )
        if not valid_resources or not attempt.needs or len(set(attempt.needs)) != len(attempt.needs):
            findings.append(Finding(attempt.position, attempt.position, "invalid_trace"))
        if attempt.retry_of is not None:
            prior = by_position.get(attempt.retry_of)
            if prior is None or attempt.retry_of >= attempt.position:
                findings.append(Finding(attempt.position, attempt.position, "invalid_trace"))

    if any(type(item.position) is not int or item.position < 0 for item in observation_list):
        return _sorted_findings(findings + [Finding(-1, -1, "invalid_trace")])
    if len({item.position for item in observation_list}) != len(observation_list):
        return _sorted_findings(findings + [Finding(-1, -1, "invalid_trace")])

    active: dict[int, set[Resource]] = {position: set() for position in by_position}
    last_rank: dict[int, tuple[int, bytes]] = {}
    rolled_back: set[int] = set()
    previous_acquisitions: dict[int, set[Resource]] = {}
    terminal: set[int] = set()
    observed_attempts: set[int] = set()

    for event in sorted(observation_list, key=lambda item: item.position):
        attempt = by_position.get(event.attempt)
        if attempt is None or event.attempt in terminal:
            findings.append(Finding(event.attempt, event.position, "invalid_trace"))
            continue
        if event.action not in ("acquire", "release", "commit", "rollback"):
            findings.append(Finding(event.attempt, event.position, "invalid_trace"))
            continue

        if attempt.position not in observed_attempts:
            observed_attempts.add(attempt.position)
            if attempt.retry_of is not None and attempt.retry_of not in rolled_back:
                findings.append(Finding(attempt.position, event.position, "retry_before_rollback"))

        if event.action in ("acquire", "release"):
            resource = event.resource
            if resource is None or resource not in attempt.needs:
                findings.append(Finding(attempt.position, event.position, "undeclared_lock"))
                continue
            if event.action == "acquire":
                if resource in active[attempt.position]:
                    findings.append(Finding(attempt.position, event.position, "duplicate_acquire"))
                    continue
                rank = _rank(resource)
                prior_rank = last_rank.get(attempt.position)
                if prior_rank is not None and rank < prior_rank:
                    findings.append(Finding(attempt.position, event.position, "lock_order_inversion"))
                last_rank[attempt.position] = rank
                active[attempt.position].add(resource)
            else:
                if resource not in active[attempt.position]:
                    findings.append(Finding(attempt.position, event.position, "release_without_acquire"))
                else:
                    active[attempt.position].remove(resource)
            continue

        if event.action == "rollback":
            terminal.add(attempt.position)
            rolled_back.add(attempt.position)
            previous_acquisitions[attempt.position] = set(active[attempt.position])
            active[attempt.position].clear()
            continue

        missing = set(attempt.needs) - active[attempt.position]
        if missing:
            reason = "missing_commit_protection"
            if (attempt.retry_of in rolled_back
                    and missing & previous_acquisitions.get(attempt.retry_of, set())):
                reason = "rolled_back_lock_reuse"
            findings.append(Finding(attempt.position, event.position, reason))
        terminal.add(attempt.position)

    return _sorted_findings(findings)


__all__ = ["Attempt", "Finding", "Observation", "Resource", "check_trace"]
