"""Bounded differential schedules for independent synthetic delivery queues.

These helpers compare fixture observations and remaining queue counts. They do
not model a socket, background concurrency, or production authorization.
"""
from math import comb

from scripts.verification.t12_delivery_fixture import DeliveryFixture


MAX_SCHEDULES = 64
MAX_STEPS = 64
MAX_RECIPIENTS = 16


def recipient_schedules(step_counts, limit=MAX_SCHEDULES):
    """Return FIFO-preserving interleavings, refusing unbounded enumeration."""
    if type(step_counts) is not dict or not step_counts:
        raise ValueError('step_counts')
    if len(step_counts) > MAX_RECIPIENTS:
        raise ValueError('recipient bound exceeded')
    if type(limit) is not int or not 1 <= limit <= MAX_SCHEDULES:
        raise ValueError('limit')
    counts = {}
    for name, count in step_counts.items():
        if type(name) is not str or not name or len(name) > 128:
            raise ValueError('recipient name')
        if type(count) is not int or count < 0:
            raise ValueError('step count')
        counts[name] = count
    names = tuple(sorted(counts))
    total_steps = sum(counts.values())
    if total_steps > MAX_STEPS:
        raise ValueError('step bound exceeded')
    schedule_count = 1
    placed = 0
    for name in names:
        schedule_count *= comb(placed + counts[name], counts[name])
        placed += counts[name]
    if schedule_count > limit:
        raise ValueError('schedule bound exceeded')

    schedules = []

    def build(prefix, remaining):
        if len(prefix) == total_steps:
            schedules.append(tuple(prefix))
            return
        for name in names:
            if remaining[name]:
                remaining[name] -= 1
                prefix.append(name)
                build(prefix, remaining)
                prefix.pop()
                remaining[name] += 1

    build([], dict(counts))
    return tuple(schedules)


def replay_recipient(capacity, prepared_payloads, decisions):
    """Replay one recipient's accepted prepares and local step decisions.

    Returns the observed handoff payloads, remaining count, and step results as
    separate values so callers cannot mistake preparation for delivery.
    """
    if type(prepared_payloads) not in (tuple, list):
        raise ValueError('prepared_payloads')
    if type(decisions) not in (tuple, list) or len(decisions) > len(prepared_payloads):
        raise ValueError('decisions')
    if any(type(value) is not bool for value in decisions):
        raise ValueError('decisions')
    step_count = len(decisions)
    decisions = iter(decisions)

    def decide(_item):
        return next(decisions)

    fixture = DeliveryFixture(capacity=capacity, decide=decide)
    for payload in prepared_payloads:
        fixture.prepare(payload)
    fixture.pause()
    results = tuple(fixture.step() for _ in range(step_count))
    handoffs = tuple(item.payload for item in fixture.observer.handoffs)
    return handoffs, fixture.pending, results


__all__ = ['MAX_SCHEDULES', 'recipient_schedules', 'replay_recipient']
