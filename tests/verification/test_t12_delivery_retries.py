"""Sequential fixture evidence for retry ordering, not transport behavior."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull


class DeliveryRetryTests(unittest.TestCase):
    def test_full_queue_retries_denial_and_fifo_recovery(self):
        decisions = []
        rejections = []
        mode = 'allow'
        fixture = None

        def decide(item):
            decisions.append(item)
            if mode == 'raise':
                for operation in (lambda: fixture.prepare(b'reentrant'), fixture.pause):
                    try:
                        operation()
                    except RuntimeError as error:
                        rejections.append(str(error))
                    else:
                        self.fail('reentrant operation succeeded')
                raise LookupError('decision unavailable')
            if mode == 'invalid':
                return 1  # Truthy, but not a boolean.
            return mode == 'allow'

        fixture = DeliveryFixture(capacity=4, decide=decide)
        for payload in (b'first', b'head', b'duplicate', b'duplicate'):
            fixture.prepare(payload)
        fixture.pause()
        self.assertEqual(fixture.step(), 'handed-off')
        first_snapshot = fixture.observer.handoffs
        self.assertEqual([(x.scope, x.payload) for x in first_snapshot],
                         [(fixture.scope, b'first')])
        fixture.prepare(b'tail')
        self.assertEqual(fixture.pending, 4)

        mode = 'raise'
        with self.assertRaisesRegex(LookupError, 'decision unavailable'):
            fixture.step()
        self.assertEqual(rejections, ['reentrant fixture operation'] * 2)
        self.assertEqual(fixture.pending, 4)
        self.assertEqual(fixture.observer.handoffs, first_snapshot)
        with self.assertRaises(QueueFull):
            fixture.prepare(b'overflow-1')
        self.assertEqual(fixture.pending, 4)
        self.assertEqual(fixture.observer.handoffs, first_snapshot)

        mode = 'invalid'
        with self.assertRaisesRegex(ValueError, 'decision must be boolean'):
            fixture.step()
        self.assertEqual(fixture.pending, 4)
        self.assertEqual(fixture.observer.handoffs, first_snapshot)
        with self.assertRaises(QueueFull):
            fixture.prepare(b'overflow-2')
        self.assertEqual(fixture.pending, 4)
        self.assertEqual(fixture.observer.handoffs, first_snapshot)

        mode = 'deny'
        self.assertEqual(fixture.step(), 'denied')
        self.assertEqual(fixture.pending, 3)
        self.assertEqual(fixture.observer.handoffs, first_snapshot)
        fixture.prepare(b'replacement')
        self.assertEqual(fixture.pending, 4)
        mode = 'allow'
        snapshots = [first_snapshot]
        for pending in (3, 2, 1, 0):
            self.assertEqual(fixture.step(), 'handed-off')
            self.assertEqual(fixture.pending, pending)
            snapshots.append(fixture.observer.handoffs)
        self.assertEqual(fixture.step(), 'empty')
        self.assertEqual(fixture.pending, 0)

        expected_decisions = [b'first', b'head', b'head', b'head',
                              b'duplicate', b'duplicate', b'tail', b'replacement']
        self.assertEqual([item.payload for item in decisions], expected_decisions)
        self.assertTrue(all(item.scope == fixture.scope for item in decisions))
        self.assertIs(decisions[1], decisions[2])
        self.assertIs(decisions[1], decisions[3])
        self.assertIsNot(decisions[4], decisions[5])
        expected_handoffs = [b'first', b'duplicate', b'duplicate', b'tail', b'replacement']
        for index, snapshot in enumerate(snapshots, start=1):
            self.assertIsInstance(snapshot, tuple)
            self.assertEqual([(item.scope, item.payload) for item in snapshot],
                             [(fixture.scope, payload) for payload in expected_handoffs[:index]])
        self.assertEqual(fixture.observer.handoffs, snapshots[-1])
        for observed, decision in zip(snapshots[-1],
                                      (decisions[0], *decisions[4:])):
            self.assertIs(observed, decision)


if __name__ == '__main__':
    unittest.main()
