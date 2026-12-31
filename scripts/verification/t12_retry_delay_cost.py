"""Reconcile synthetic command delay, attempt time and post-success work.

Times are integer nanoseconds on one caller-supplied monotonic timeline. The
observer does not generate attempts or infer outcomes. An unfinished attempt
is observed through the inclusive cutoff, and overlapping attempts contribute
the union of their active intervals rather than being counted twice.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence


MAX_ROWS = 1_000_000


@dataclass(frozen=True)
class Command:
    """One logical command offer, scoped by board and command identifiers."""

    board_id: str
    command_id: str
    offered_at_ns: int


@dataclass(frozen=True)
class Attempt:
    """One dispatch attempt; ``completed_at_ns=None`` means still unresolved."""

    board_id: str
    command_id: str
    attempt_number: int
    dispatched_at_ns: int
    completed_at_ns: int | None
    succeeded: bool


def _integer(value: object, field: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(f"invalid {field}")
    return value


def _identifier(value: object, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"invalid {field}")
    return value


def _union_duration(intervals: list[tuple[int, int]]) -> int:
    """Return the duration of a sorted or unsorted collection of half-open spans."""
    if not intervals:
        return 0
    ordered = sorted(intervals)
    start, end = ordered[0]
    total = 0
    for next_start, next_end in ordered[1:]:
        if next_start > end:
            total += end - start
            start, end = next_start, next_end
        elif next_end > end:
            end = next_end
    return total + end - start


def measure_retry_delay_cost(
    commands: Sequence[Command], attempts: Sequence[Attempt], *, cutoff_ns: int
) -> dict[str, object]:
    """Return deterministic per-command and reconciled aggregate durations.

    For a command, elapsed time ends at its earliest observed successful
    completion, or at ``cutoff_ns`` when no success is known by then. The
    interval from offer to first dispatch is first-dispatch wait. After the
    first dispatch, the sweep partitions elapsed time into the union of active
    attempt intervals and the gaps between them. Work still active after
    success is reported separately as ``late_work_ns`` and is not added to the
    pre-success components. An attempt completing after the cutoff is censored
    at that cutoff, including a reported success beyond the observation window.
    """
    if type(cutoff_ns) is not int or cutoff_ns < 0:
        raise ValueError("invalid cutoff_ns")
    if (not isinstance(commands, Sequence) or isinstance(commands, (str, bytes))
            or len(commands) > MAX_ROWS):
        raise ValueError("commands must be a bounded sequence")
    if (not isinstance(attempts, Sequence) or isinstance(attempts, (str, bytes))
            or len(attempts) > MAX_ROWS):
        raise ValueError("attempts must be a bounded sequence")

    registered: dict[tuple[str, str], Command] = {}
    for item in commands:
        if not isinstance(item, Command):
            raise ValueError("invalid command record")
        board_id = _identifier(item.board_id, "board_id")
        command_id = _identifier(item.command_id, "command_id")
        offered = _integer(item.offered_at_ns, "offered_at_ns")
        if offered > cutoff_ns:
            raise ValueError("command offered after cutoff")
        key = (board_id, command_id)
        if key in registered:
            raise ValueError("duplicate command identity")
        registered[key] = item

    by_command: dict[tuple[str, str], list[tuple[int, int, int, bool]]] = {
        key: [] for key in registered
    }
    identities: set[tuple[str, str, int]] = set()
    for item in attempts:
        if not isinstance(item, Attempt):
            raise ValueError("invalid attempt record")
        board_id = _identifier(item.board_id, "board_id")
        command_id = _identifier(item.command_id, "command_id")
        number = _integer(item.attempt_number, "attempt_number")
        if number < 1:
            raise ValueError("invalid attempt_number")
        dispatched = _integer(item.dispatched_at_ns, "dispatched_at_ns")
        if type(item.succeeded) is not bool:
            raise ValueError("invalid succeeded")
        key = (board_id, command_id)
        command = registered.get(key)
        if command is None:
            raise ValueError("attempt has no registered command")
        if dispatched < command.offered_at_ns or dispatched > cutoff_ns:
            raise ValueError("attempt dispatch is outside command observation")
        identity = (board_id, command_id, number)
        if identity in identities:
            raise ValueError("duplicate attempt identity")
        identities.add(identity)
        completed = item.completed_at_ns
        if completed is not None:
            completed = _integer(completed, "completed_at_ns")
            if completed < dispatched:
                raise ValueError("attempt completed before dispatch")
        if item.succeeded and completed is None:
            raise ValueError("successful attempt has no completion")
        effective_end = cutoff_ns if completed is None else min(completed, cutoff_ns)
        by_command[key].append((number, dispatched, effective_end, item.succeeded
                                and completed is not None and completed <= cutoff_ns))

    rows: list[dict[str, object]] = []
    for key in sorted(registered):
        command = registered[key]
        observed = sorted(by_command[key], key=lambda row: (row[1], row[0]))
        first_dispatch = observed[0][1] if observed else None
        successes = [end for _, _, end, succeeded in observed if succeeded]
        success_at = min(successes) if successes else None
        accounted_until = cutoff_ns if success_at is None else success_at
        if first_dispatch is None:
            first_wait = accounted_until - command.offered_at_ns
            running = retry_wait = 0
        else:
            first_wait = first_dispatch - command.offered_at_ns
            active = [(start, min(end, accounted_until))
                      for _, start, end, _ in observed
                      if start < accounted_until and min(end, accounted_until) > start]
            running = _union_duration(active)
            after_first_dispatch = accounted_until - first_dispatch
            retry_wait = after_first_dispatch - running
            if retry_wait < 0:
                raise ValueError("attempt intervals exceed accounted command duration")

        if success_at is None:
            late_work = 0
        else:
            late_intervals = [(max(start, success_at), min(end, cutoff_ns))
                              for _, start, end, _ in observed
                              if start < cutoff_ns and min(end, cutoff_ns) > success_at]
            late_work = _union_duration(late_intervals)

        reconciled = first_wait + running + retry_wait
        if reconciled != accounted_until - command.offered_at_ns:
            raise ValueError("component durations do not reconcile")
        rows.append({
            "board_id": key[0],
            "command_id": key[1],
            "offered_at_ns": command.offered_at_ns,
            "first_dispatch_at_ns": first_dispatch,
            "success_at_ns": success_at,
            "accounted_until_ns": accounted_until,
            "censored": success_at is None,
            "attempt_count": len(observed),
            "retry_attempt_count": sum(number > 1 for number, _, _, _ in observed),
            "first_dispatch_wait_ns": first_wait,
            "running_attempts_ns": running,
            "retry_wait_ns": retry_wait,
            "late_work_ns": late_work,
            "reconciled_ns": reconciled,
        })

    total_fields = (
        "attempt_count", "retry_attempt_count", "first_dispatch_wait_ns",
        "running_attempts_ns", "retry_wait_ns", "late_work_ns", "reconciled_ns",
    )
    totals = {field: sum(row[field] for row in rows) for field in total_fields}
    return {"cutoff_ns": cutoff_ns, "commands": rows, "totals": totals}
