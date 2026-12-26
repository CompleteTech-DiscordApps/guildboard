"""Deterministic synthetic release schedules, not runtime policy tests."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull


class DeliveryFixtureTests(unittest.TestCase):
    def setUp(self):
        self.allowed = True
        self.fixture = DeliveryFixture(capacity=2, decide=lambda item: self.allowed)

    def test_queued_release_is_observed_only_at_handoff(self):
        f = self.fixture
        f.prepare(b'first')
        self.assertEqual(f.observer.handoffs, ())
        self.assertEqual(f.pending, 1)
        f.pause()
        self.assertEqual(f.observer.handoffs, ())
        self.assertEqual(f.step(), 'handed-off')
        self.assertEqual([(x.scope, x.payload) for x in f.observer.handoffs], [(f.scope, b'first')])
        self.assertEqual(f.step(), 'empty')

    def test_withdrawal_before_handoff_suppresses_release(self):
        f = self.fixture
        f.prepare(b'secret')
        f.pause()
        self.allowed = False
        self.assertEqual(f.step(), 'denied')
        self.assertEqual(f.observer.handoffs, ())
        self.assertEqual(f.pending, 0)

    def test_handoff_before_withdrawal_remains_observed(self):
        f = self.fixture
        f.prepare(b'first')
        f.pause()
        self.assertEqual(f.step(), 'handed-off')
        self.allowed = False
        self.assertEqual([x.payload for x in f.observer.handoffs], [b'first'])

    def test_withdrawal_between_chunks(self):
        f = self.fixture
        f.prepare(b'chunk-1')
        f.prepare(b'chunk-2')
        f.pause()
        self.assertEqual(f.step(), 'handed-off')
        self.allowed = False
        self.assertEqual(f.step(), 'denied')
        self.assertEqual([x.payload for x in f.observer.handoffs], [b'chunk-1'])

    def test_overflow_does_not_affect_another_fixture(self):
        f = self.fixture
        other = DeliveryFixture(capacity=1, decide=lambda item: True)
        self.assertNotEqual(f.scope, other.scope)
        f.prepare(b'a')
        f.prepare(b'b')
        with self.assertRaises(QueueFull):
            f.prepare(b'overflow')
        self.assertEqual(f.pending, 2)
        self.assertEqual(f.observer.handoffs, ())
        other.prepare(b'other')
        other.pause()
        self.assertEqual(other.step(), 'handed-off')
        self.assertEqual([x.payload for x in other.observer.handoffs], [b'other'])
        self.assertEqual(f.observer.handoffs, ())

    def test_failure_retains_item_and_has_no_handoff(self):
        def failure(item):
            raise RuntimeError('decision unavailable')
        f = DeliveryFixture(capacity=1, decide=failure)
        f.prepare(b'a')
        f.pause()
        with self.assertRaisesRegex(RuntimeError, 'unavailable'):
            f.step()
        self.assertEqual(f.pending, 1)
        self.assertEqual(f.observer.handoffs, ())

    def test_invalid_inputs_and_explicit_pause(self):
        for capacity in (0, -1, True, 1025):
            with self.subTest(capacity=capacity), self.assertRaises(ValueError):
                DeliveryFixture(capacity=capacity, decide=lambda item: True)
        f = self.fixture
        for item in ('text', b'', b'x' * 65537):
            with self.subTest(item=type(item)), self.assertRaises(ValueError):
                f.prepare(item)
        f.prepare(b'a')
        with self.assertRaises(RuntimeError):
            f.step()
        self.assertEqual(f.pending, 1)
        self.assertEqual(f.observer.handoffs, ())

    def test_non_boolean_decision_fails_closed_and_can_retry(self):
        result = [None]
        f = DeliveryFixture(capacity=1, decide=lambda item: result[0])
        f.prepare(b'a')
        f.pause()
        with self.assertRaises(ValueError):
            f.step()
        self.assertEqual(f.pending, 1)
        self.assertEqual(f.observer.handoffs, ())
        result[0] = True
        self.assertEqual(f.step(), 'handed-off')

    def test_decision_cannot_reenter_queue(self):
        f = None
        def reenter(item):
            f.step()
            return True
        f = DeliveryFixture(capacity=1, decide=reenter)
        f.prepare(b'a')
        f.pause()
        with self.assertRaises(RuntimeError):
            f.step()
        self.assertEqual(f.pending, 1)
        self.assertEqual(f.observer.handoffs, ())


if __name__ == '__main__':
    unittest.main()
