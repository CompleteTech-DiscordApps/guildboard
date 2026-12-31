"""Manual synthetic fanout schedules over independent DeliveryFixture queues."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture
from scripts.verification.t12_delivery_fork import DeliveryFork


class DeliveryForkTests(unittest.TestCase):
    def test_full_queue_paused_recipient_and_distinct_identical_submissions(self):
        allowed = {'slow': True, 'free': True}
        decisions = []

        def decide(item):
            decisions.append((item.scope, item.payload))
            return allowed[item.scope]

        slow = DeliveryFixture(capacity=1, decide=decide)
        free = DeliveryFixture(capacity=3, decide=decide)
        allowed.update({slow.scope: True, free.scope: True})
        fork = DeliveryFork({'slow': slow, 'free': free})
        slow.pause()
        free.pause()

        first = fork.submit(b'same')
        second = fork.submit(b'same')
        self.assertNotEqual(first, second)
        self.assertEqual(fork.outcomes(first), {'slow': 'prepared', 'free': 'prepared'})
        self.assertEqual(fork.outcomes(second), {'slow': 'full', 'free': 'prepared'})
        self.assertEqual(slow.observer.handoffs, ())
        self.assertEqual(free.observer.handoffs, ())

        # The full, paused queue does not prevent explicitly stepping its peer.
        self.assertEqual(fork.step('free'), 'handed-off')
        self.assertEqual(fork.step('free'), 'handed-off')
        self.assertEqual(fork.outcomes(first), {'slow': 'prepared', 'free': 'handed-off'})
        self.assertEqual(fork.outcomes(second), {'slow': 'full', 'free': 'handed-off'})
        self.assertEqual(fork.step('free'), 'empty')
        self.assertEqual(fork.step('slow'), 'handed-off')

        self.assertEqual(
            [(item.scope, item.payload) for item in free.observer.handoffs],
            [(free.scope, b'same'), (free.scope, b'same')],
        )
        self.assertEqual(
            [(item.scope, item.payload) for item in slow.observer.handoffs],
            [(slow.scope, b'same')],
        )
        self.assertEqual(
            decisions,
            [(free.scope, b'same'), (free.scope, b'same'), (slow.scope, b'same')],
        )

    def test_decision_exception_preserves_only_its_recipient_pending_item(self):
        mode = {'blocked': 'raise'}
        received = []

        def decide(item):
            received.append((item.scope, item.payload))
            if item.scope == blocked.scope and mode['blocked'] == 'raise':
                raise LookupError('decision unavailable')
            return item.scope != blocked.scope

        blocked = DeliveryFixture(capacity=2, decide=decide)
        flowing = DeliveryFixture(capacity=2, decide=decide)
        fork = DeliveryFork({'blocked': blocked, 'flowing': flowing})
        blocked.pause()
        flowing.pause()
        submission = fork.submit(b'item')

        with self.assertRaisesRegex(LookupError, 'decision unavailable'):
            fork.step('blocked')
        self.assertEqual(blocked.pending, 1)
        self.assertEqual(blocked.observer.handoffs, ())
        self.assertEqual(fork.outcomes(submission), {'blocked': 'prepared', 'flowing': 'prepared'})

        self.assertEqual(fork.step('flowing'), 'handed-off')
        mode['blocked'] = 'deny'
        self.assertEqual(fork.step('blocked'), 'denied')
        self.assertEqual(fork.outcomes(submission), {'blocked': 'denied', 'flowing': 'handed-off'})
        self.assertEqual([item.payload for item in flowing.observer.handoffs], [b'item'])
        self.assertEqual(blocked.observer.handoffs, ())
        self.assertEqual(
            received,
            [(blocked.scope, b'item'), (flowing.scope, b'item'), (blocked.scope, b'item')],
        )

    def test_replacement_marks_backlog_and_does_not_resubmit_received_peer(self):
        original = DeliveryFixture(capacity=2, decide=lambda item: True)
        peer = DeliveryFixture(capacity=2, decide=lambda item: True)
        fork = DeliveryFork({'replaceable': original, 'peer': peer})
        original.pause()
        peer.pause()
        observed = []

        first = fork.submit(b'first')
        self.assertEqual(fork.step('peer'), 'handed-off')
        observed.append(('peer', peer.observer.handoffs[-1].payload))

        replacement = DeliveryFixture(capacity=2, decide=lambda item: True)
        replacement.pause()
        fork.replace('replaceable', replacement)
        self.assertEqual(fork.outcomes(first), {'replaceable': 'replaced', 'peer': 'handed-off'})
        self.assertEqual(original.pending, 1)

        second = fork.submit(b'second')
        self.assertEqual(fork.step('replaceable'), 'handed-off')
        observed.append(('replaceable', replacement.observer.handoffs[-1].payload))
        self.assertEqual(fork.step('peer'), 'handed-off')
        observed.append(('peer', peer.observer.handoffs[-1].payload))
        self.assertEqual(fork.outcomes(second), {'replaceable': 'handed-off', 'peer': 'handed-off'})
        self.assertEqual(observed, [('peer', b'first'), ('replaceable', b'second'), ('peer', b'second')])
        self.assertEqual([item.payload for item in peer.observer.handoffs], [b'first', b'second'])
        self.assertEqual([item.payload for item in replacement.observer.handoffs], [b'second'])

    def test_validation_and_observations_are_read_only(self):
        fixture = DeliveryFixture(capacity=1, decide=lambda item: True)
        with self.assertRaises(ValueError):
            DeliveryFork({})
        with self.assertRaises(ValueError):
            DeliveryFork({'bad': object()})
        shared = DeliveryFixture(capacity=1, decide=lambda item: True)
        with self.assertRaises(ValueError):
            DeliveryFork({'left': shared, 'right': shared})
        occupied = DeliveryFixture(capacity=1, decide=lambda item: True)
        occupied.prepare(b'occupied')
        with self.assertRaises(ValueError):
            DeliveryFork({'occupied': occupied})
        fork = DeliveryFork({'one': fixture})
        fixture.pause()
        with self.assertRaises(ValueError):
            fork.submit(b'')
        with self.assertRaises(KeyError):
            fork.outcomes('missing')
        submission = fork.submit(b'ok')
        snapshot = fork.outcomes(submission)
        snapshot['one'] = 'changed'
        self.assertEqual(fork.outcomes(submission), {'one': 'prepared'})
        self.assertEqual(fork.step('one'), 'handed-off')
        self.assertEqual(fork.outcomes(submission), {'one': 'handed-off'})
        with self.assertRaises(KeyError):
            fork.step('missing')


if __name__ == '__main__':
    unittest.main()
