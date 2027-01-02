"""Bounded FIFO reference-model checks for the synthetic delivery fixture."""
from collections import deque
from itertools import product
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull


class _ReferenceQueue:
    """Small specification model with no dependency on fixture internals."""

    def __init__(self, capacity):
        self.capacity = capacity
        self.pending = deque()
        self.paused = False
        self.allowed = True
        self.decisions = []
        self.handoffs = []

    def apply(self, operation):
        kind, value = operation
        if kind == 'allow':
            self.allowed = True
            return None
        if kind == 'deny':
            self.allowed = False
            return None
        if kind == 'pause':
            self.paused = True
            return None
        if kind == 'prepare':
            if len(self.pending) == self.capacity:
                return 'queue-full'
            self.pending.append(value)
            return None
        if not self.paused:
            return 'not-paused'
        if not self.pending:
            return 'empty'
        payload = self.pending.popleft()
        self.decisions.append(payload)
        if self.allowed:
            self.handoffs.append(payload)
            return 'handed-off'
        return 'denied'


class DeliveryReferenceModelTests(unittest.TestCase):
    # Equal payload operations are separate queue entries; b'A' and b'B' are
    # distinct values, while both b'A' operations deliberately compare equal.
    OPERATIONS = (
        ('prepare', b'A'), ('prepare', b'B'), ('prepare', b'A'),
        ('pause', None), ('step', None), ('allow', None), ('deny', None),
    )

    def assert_trace_matches(self, capacity, trace):
        model = _ReferenceQueue(capacity)
        active = {'allow': True}
        decisions = []

        def decide(item):
            decisions.append(item.payload)
            return active['allow']

        fixture = DeliveryFixture(capacity=capacity, decide=decide)
        for index, operation in enumerate(trace, start=1):
            prefix = trace[:index]
            expected = model.apply(operation)
            kind, value = operation
            if kind in ('allow', 'deny'):
                active['allow'] = kind == 'allow'
                actual = None
            elif kind == 'pause':
                fixture.pause()
                actual = None
            elif kind == 'prepare':
                if expected == 'queue-full':
                    try:
                        fixture.prepare(value)
                    except QueueFull:
                        actual = 'queue-full'
                    else:
                        actual = 'accepted'
                else:
                    fixture.prepare(value)
                    actual = None
            else:
                if expected == 'not-paused':
                    try:
                        fixture.step()
                    except RuntimeError:
                        actual = 'not-paused'
                    else:
                        actual = 'returned'
                else:
                    actual = fixture.step()

            context = f'capacity={capacity}, minimal failing prefix={prefix!r}'
            self.assertEqual(actual, expected, context)
            self.assertEqual(fixture.pending, len(model.pending), context)
            self.assertEqual(decisions, model.decisions, context)
            self.assertEqual(
                [item.payload for item in fixture.observer.handoffs],
                model.handoffs, context,
            )

    def test_exhaustive_short_traces_match_fifo_model_at_every_prefix(self):
        # Seven choices to depth five gives 19,608 traces per capacity, each
        # checked after every operation. This covers prepare/full, pause, steps
        # before and after pause, empty steps, and changing authorization state.
        for capacity in (1, 2):
            for length in range(6):
                for trace in product(self.OPERATIONS, repeat=length):
                    with self.subTest(capacity=capacity, trace=trace):
                        self.assert_trace_matches(capacity, trace)


if __name__ == '__main__':
    unittest.main()
