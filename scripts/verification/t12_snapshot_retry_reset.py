"""Bounded retry traces for the offline E07/F10 scalar snapshot fixture."""
from dataclasses import dataclass

from scripts.verification.t12_snapshot_observations import Event, Snapshot, observe


MAX_ATTEMPTS = 16


@dataclass(frozen=True)
class Attempt:
    snapshot: Snapshot
    events: tuple[Event, ...]
    interrupt_after: int | None = None
    max_bytes: int = 65536


def _observe_attempt(attempt, scope, target, expected, prior):
    calls = []

    def append_digit(value, data):
        calls.append((value, data))
        if not data.isdigit() or len(data) > (19 if value is None else 1):
            raise ValueError('expected a decimal snapshot or one event digit')
        return int(data) if value is None else 10 * value + int(data)

    result = observe(attempt.snapshot, attempt.events, target, expected, prior,
                     append_digit, scope=scope, max_bytes=attempt.max_bytes,
                     interrupt_after=attempt.interrupt_after)
    return {**result, 'calls': tuple(calls)}


def run_retries(attempts, *, scope, target, expected, prior):
    """Replay a finite plan against one independently supplied scope and target.

    Each observation starts with a fresh decimal snapshot and its own call log.
    Only the visible scalar returned by the observer crosses attempt boundaries.
    The observer enforces its event and byte limits separately on every attempt.
    """
    if (type(attempts) is not tuple or not 1 <= len(attempts) <= MAX_ATTEMPTS
            or any(type(attempt) is not Attempt for attempt in attempts)):
        raise ValueError('invalid retry plan')
    if scope is None:
        raise ValueError('a fixed scope is required')

    trace = []
    visible = prior
    for attempt in attempts:
        observation = _observe_attempt(attempt, scope, target, expected, visible)
        trace.append(observation)
        visible = observation['visible']
    return tuple(trace)
