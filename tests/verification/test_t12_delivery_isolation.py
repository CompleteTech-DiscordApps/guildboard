"""Finite two-queue isolation schedules; not socket fairness evidence."""
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture, QueueFull


class DeliveryIsolationTests(unittest.TestCase):
    def run_stall_schedule(self, stalled_name, failure_before_other):
        decisions = []
        access = {}
        fail_once = set()

        def decide(item):
            decisions.append((item.scope, item.payload))
            if item.scope in fail_once:
                fail_once.remove(item.scope)
                raise LookupError('temporary authority failure')
            return access[item.scope]

        fixtures = {
            'left': DeliveryFixture(capacity=2, decide=decide),
            'right': DeliveryFixture(capacity=2, decide=decide),
        }
        left, right = fixtures['left'], fixtures['right']
        self.assertNotEqual(left.scope, right.scope)
        access.update({left.scope: True, right.scope: True})
        for fixture in fixtures.values():
            fixture.pause()

        # Equal-length payloads stay distinguishable at each independent observer.
        payloads = {
            'left': (b'L1!!', b'L2!!', b'L3!!'),
            'right': (b'R1!!', b'R2!!', b'R3!!'),
        }
        for name, fixture in fixtures.items():
            fixture.prepare(payloads[name][0])
            fixture.prepare(payloads[name][1])

        stalled = fixtures[stalled_name]
        flowing_name = 'right' if stalled_name == 'left' else 'left'
        flowing = fixtures[flowing_name]
        fail_once.add(stalled.scope)

        def fail_stalled_head():
            with self.assertRaisesRegex(LookupError, 'temporary authority failure'):
                stalled.step()
            self.assertEqual(stalled.pending, 2)
            self.assertEqual(stalled.observer.handoffs, ())

        def step_flowing_head():
            self.assertEqual(flowing.step(), 'handed-off')
            self.assertEqual(flowing.pending, 1)

        # Reverse which receiver gets the first scheduling opportunity in the
        # two queue assignments, while the stalled receiver remains full.
        if failure_before_other:
            fail_stalled_head()
            step_flowing_head()
        else:
            step_flowing_head()
            fail_stalled_head()

        # A failed attempt did not free capacity or replace either pending item.
        self.assertEqual(stalled.pending, 2)
        with self.assertRaises(QueueFull):
            stalled.prepare(payloads[stalled_name][2])
        self.assertEqual(stalled.pending, 2)
        self.assertEqual(flowing.step(), 'handed-off')
        self.assertEqual(flowing.pending, 0)
        self.assertEqual(flowing.step(), 'empty')

        # Revoke only the stalled scope. Its original head is denied, then the
        # next original item is observed by the decision source and denied too.
        access[stalled.scope] = False
        access[flowing.scope] = True
        self.assertEqual(stalled.step(), 'denied')
        self.assertEqual(stalled.pending, 1)
        self.assertEqual(stalled.step(), 'denied')
        self.assertEqual(stalled.pending, 0)

        expected_flowing = [
            (flowing.scope, payloads[flowing_name][0]),
            (flowing.scope, payloads[flowing_name][1]),
        ]
        self.assertEqual(
            [(item.scope, item.payload) for item in flowing.observer.handoffs],
            expected_flowing,
        )
        self.assertEqual(stalled.observer.handoffs, ())
        self.assertEqual(
            decisions,
            [
                (stalled.scope, payloads[stalled_name][0]),
                (flowing.scope, payloads[flowing_name][0]),
                (flowing.scope, payloads[flowing_name][1]),
                (stalled.scope, payloads[stalled_name][0]),
                (stalled.scope, payloads[stalled_name][1]),
            ] if failure_before_other else [
                (flowing.scope, payloads[flowing_name][0]),
                (stalled.scope, payloads[stalled_name][0]),
                (flowing.scope, payloads[flowing_name][1]),
                (stalled.scope, payloads[stalled_name][0]),
                (stalled.scope, payloads[stalled_name][1]),
            ],
        )

    def test_left_queue_stalls_while_right_queue_progresses(self):
        self.run_stall_schedule('left', failure_before_other=True)

    def test_right_queue_stalls_while_left_queue_progresses(self):
        self.run_stall_schedule('right', failure_before_other=False)


if __name__ == '__main__':
    unittest.main()
