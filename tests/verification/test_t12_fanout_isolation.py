"""Differential FIFO fanout schedules over isolated synthetic fixtures."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull
from scripts.verification.t12_fanout_isolation import (
    MAX_SCHEDULES,
    recipient_schedules,
    replay_recipient,
)
from scripts.verification.t12_delivery_fork import DeliveryFork


class FanoutIsolationTests(unittest.TestCase):
    def test_relative_schedules_preserve_each_recipient_fifo(self):
        schedules = recipient_schedules({'slow': 2, 'fast': 2})
        self.assertEqual(len(schedules), 6)
        self.assertEqual(schedules, recipient_schedules({'fast': 2, 'slow': 2}))
        for schedule in schedules:
            self.assertEqual(schedule.count('slow'), 2)
            self.assertEqual(schedule.count('fast'), 2)
            # Each occurrence advances only that queue's next local action.
            self.assertEqual(tuple(n for n in schedule if n == 'slow'), ('slow', 'slow'))
            self.assertEqual(tuple(n for n in schedule if n == 'fast'), ('fast', 'fast'))

    def test_differential_observations_hold_for_every_bounded_interleaving(self):
        schedules = recipient_schedules({'slow': 1, 'fast': 2})
        self.assertEqual(len(schedules), 3)
        for schedule in schedules:
            with self.subTest(schedule=schedule):
                release = {'slow': True, 'fast': True}
                by_scope = {}
                decisions = {'slow': [], 'fast': []}
                capacities = {'slow': 1, 'fast': 2}

                def decide(item):
                    name = by_scope[item.scope]
                    decisions[name].append(release[name])
                    return release[name]

                fixtures = {
                    name: DeliveryFixture(capacity=capacity, decide=decide)
                    for name, capacity in capacities.items()
                }
                by_scope.update({fixture.scope: name for name, fixture in fixtures.items()})
                self.assertEqual(len(set(by_scope)), 2)
                fork = DeliveryFork(fixtures)
                for fixture in fixtures.values():
                    fixture.pause()
                first = fork.submit(b'duplicate')
                second = fork.submit(b'duplicate')
                self.assertNotEqual(first, second)
                self.assertEqual(fork.outcomes(second), {'slow': 'full', 'fast': 'prepared'})

                local_steps = {'slow': 0, 'fast': 0}
                actual_results = {'slow': [], 'fast': []}
                for name in schedule:
                    if name == 'fast' and local_steps[name] == 1:
                        release[name] = False
                    actual_results[name].append(fork.step(name))
                    local_steps[name] += 1

                self.assertEqual(actual_results['slow'], ['handed-off'])
                self.assertEqual(actual_results['fast'], ['handed-off', 'denied'])
                for name, fixture in fixtures.items():
                    expected_handoffs, expected_pending, expected_results = replay_recipient(
                        capacities[name],
                        (b'duplicate',) if name == 'slow' else (b'duplicate', b'duplicate'),
                        tuple(decisions[name]),
                    )
                    self.assertEqual(
                        tuple(item.payload for item in fixture.observer.handoffs),
                        expected_handoffs,
                    )
                    self.assertEqual(fixture.pending, expected_pending)
                    self.assertEqual(tuple(actual_results[name]), expected_results)
                self.assertEqual(fork.outcomes(first), {
                    'slow': 'handed-off', 'fast': 'handed-off'
                })

    def test_fanout_matches_independent_replays_with_full_slow_queue_and_denial(self):
        release = {'slow': True, 'fast': True}
        slow_decisions = []
        fast_decisions = []
        by_scope = {}

        def decide(item):
            name = by_scope[item.scope]
            if name == 'slow':
                slow_decisions.append(release[name])
            else:
                fast_decisions.append(release[name])
            return release[name]

        slow = DeliveryFixture(capacity=1, decide=decide)
        fast = DeliveryFixture(capacity=3, decide=decide)
        by_scope.update({slow.scope: 'slow', fast.scope: 'fast'})
        self.assertNotEqual(slow.scope, fast.scope)
        fork = DeliveryFork({'slow': slow, 'fast': fast})
        slow.pause()
        fast.pause()

        payloads = (b'duplicate', b'duplicate', b'tail')
        submissions = tuple(fork.submit(payload) for payload in payloads)
        self.assertEqual(len(set(submissions)), len(payloads))
        prepared = {
            'slow': [payloads[0]],
            'fast': list(payloads),
        }
        self.assertEqual(fork.outcomes(submissions[0]), {'slow': 'prepared', 'fast': 'prepared'})
        self.assertEqual(fork.outcomes(submissions[1]), {'slow': 'full', 'fast': 'prepared'})
        self.assertEqual(fork.outcomes(submissions[2]), {'slow': 'full', 'fast': 'prepared'})
        self.assertEqual(slow.pending, 1)
        self.assertEqual(fast.pending, 3)

        # Fast progresses while slow is full; a later policy change denies only
        # the next fast item. The schedule varies inter-recipient step order.
        results = {'slow': [], 'fast': []}
        schedule = ('fast', 'slow', 'fast', 'fast')
        for index, name in enumerate(schedule):
            if index == 2:
                release['fast'] = False
            results[name].append(fork.step(name))
        self.assertEqual(fork.step('slow'), 'empty')
        self.assertEqual(fork.step('fast'), 'empty')
        self.assertEqual(results, {
            'slow': ['handed-off'],
            'fast': ['handed-off', 'denied', 'denied'],
        })

        # Compare actual observations and remaining work separately from the
        # prepare outcomes. Replay decisions and payloads in each queue alone.
        actual_handoffs = {
            'slow': tuple(item.payload for item in slow.observer.handoffs),
            'fast': tuple(item.payload for item in fast.observer.handoffs),
        }
        remaining = {'slow': slow.pending, 'fast': fast.pending}
        replayed = {
            'slow': replay_recipient(1, prepared['slow'], tuple(slow_decisions)),
            'fast': replay_recipient(3, prepared['fast'], tuple(fast_decisions)),
        }
        self.assertEqual(actual_handoffs, {
            name: replayed[name][0] for name in ('slow', 'fast')
        })
        self.assertEqual(remaining, {
            name: replayed[name][1] for name in ('slow', 'fast')
        })
        self.assertEqual(results, {
            name: list(replayed[name][2]) for name in ('slow', 'fast')
        })
        self.assertEqual(remaining, {'slow': 0, 'fast': 0})
        self.assertEqual(actual_handoffs, {
            'slow': (b'duplicate',),
            'fast': (b'duplicate',),
        })
        # Duplicate bytes were distinct submissions; no byte-based collapse.
        self.assertNotEqual(submissions[0], submissions[1])
        self.assertEqual(fork.outcomes(submissions[0]), {
            'slow': 'handed-off', 'fast': 'handed-off'
        })
        self.assertEqual(fork.outcomes(submissions[1]), {
            'slow': 'full', 'fast': 'denied'
        })
        self.assertEqual(fork.outcomes(submissions[2]), {
            'slow': 'full', 'fast': 'denied'
        })

    def test_bounded_schedule_exhaustion_and_invalid_inputs(self):
        with self.assertRaisesRegex(ValueError, 'schedule bound'):
            recipient_schedules({'left': 5, 'right': 5})
        self.assertLessEqual(MAX_SCHEDULES, 64)
        for counts, limit in (({}, 2), ({'x': -1}, 2), ({'x': True}, 2),
                              ({'': 0}, 2), ({'x': 0}, 0)):
            with self.subTest(counts=counts, limit=limit), self.assertRaises(ValueError):
                recipient_schedules(counts, limit=limit)
        with self.assertRaises(QueueFull):
            replay_recipient(1, [b'a', b'b'], [True])

    def test_schedule_step_and_recipient_bounds(self):
        self.assertEqual(recipient_schedules({'only': 64}), (('only',) * 64,))
        for counts in ({'only': 65}, {'only': 1000}, {'a': 64, 'b': 1}):
            with self.subTest(counts=counts), self.assertRaisesRegex(ValueError, 'step bound'):
                recipient_schedules(counts)
        self.assertEqual(recipient_schedules({str(i): 0 for i in range(16)}), ((),))
        with self.assertRaisesRegex(ValueError, 'recipient bound'):
            recipient_schedules({str(i): 0 for i in range(17)})

    def test_recipients_use_independent_scopes_and_empty_drains(self):
        left = DeliveryFixture(capacity=1, decide=lambda _item: True)
        right = DeliveryFixture(capacity=1, decide=lambda _item: True)
        self.assertNotEqual(left.scope, right.scope)
        fork = DeliveryFork({'left': left, 'right': right})
        left.pause()
        right.pause()
        submission = fork.submit(b'one')
        self.assertEqual(fork.step('right'), 'handed-off')
        self.assertEqual(fork.step('left'), 'handed-off')
        self.assertEqual(fork.step('left'), 'empty')
        self.assertEqual(fork.step('right'), 'empty')
        self.assertEqual(fork.outcomes(submission), {
            'left': 'handed-off', 'right': 'handed-off'
        })
        self.assertEqual([item.payload for item in left.observer.handoffs], [b'one'])
        self.assertEqual([item.payload for item in right.observer.handoffs], [b'one'])


if __name__ == '__main__':
    unittest.main()
