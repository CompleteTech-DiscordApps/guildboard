"""Offline E07/F10 synthetic snapshot observations, not product recovery tests."""
import hashlib
import unittest
from dataclasses import replace

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe


def blob(data):
    return Blob(data, len(data), hashlib.sha256(data).hexdigest())


def reducer(value, data):
    number = int(data.decode('ascii'))
    return number if value is None else value + number


class SnapshotObservations(unittest.TestCase):
    def setUp(self):
        self.snapshot = Snapshot('guild', 'board', 'lineage', 4, blob(b'10'))
        self.events = (Event('guild', 'board', 'lineage', 5, blob(b'3')),
                       Event('guild', 'board', 'lineage', 6, blob(b'-2')))
        self.prior = 91

    def run_case(self, snapshot=None, events=None, target=6, expected=11, **kwargs):
        return observe(snapshot or self.snapshot, self.events if events is None else events,
                       target, expected, self.prior, reducer, **kwargs)

    def assert_isolated(self, result, reason):
        self.assertEqual(result['status'], reason)
        self.assertEqual(result['visible'], self.prior)
        self.assertEqual(result['evidenceClass'], 'fixture')

    def test_exact_cut_and_ordered_tail(self):
        result = self.run_case(events=(), target=4, expected=10)
        self.assertEqual((result['status'], result['visible']), ('promoted', 10))
        result = self.run_case()
        self.assertEqual((result['status'], result['visible']), ('promoted', 11))
        self.assertEqual(result['evidenceClass'], 'fixture')

    def test_gap_duplicate_out_of_order_and_outside_target(self):
        for events in ((self.events[1],), (self.events[0], self.events[0]),
                       self.events[::-1], (*self.events, replace(self.events[1], revision=7)), ()):
            with self.subTest(events=events):
                self.assert_isolated(self.run_case(events=events), 'invalid_tail')

    def test_wrong_scope_or_lineage_at_each_boundary(self):
        for field in ('guild', 'board', 'lineage'):
            with self.subTest(snapshot=field):
                self.assert_isolated(self.run_case(snapshot=replace(self.snapshot, **{field: 'other'}),
                    scope=('guild', 'board', 'lineage')), 'scope_mismatch')
            for index in range(2):
                events = list(self.events)
                events[index] = replace(events[index], **{field: 'other'})
                with self.subTest(event=field, index=index):
                    self.assert_isolated(self.run_case(events=tuple(events)), 'scope_mismatch')

    def test_truncation_and_corruption_of_each_blob(self):
        for index in (-1, 0, 1):
            original = self.snapshot.payload if index == -1 else self.events[index].payload
            for data in (original.data[:-1], b'X' * len(original.data)):
                damaged = replace(original, data=data)
                if index == -1:
                    result = self.run_case(snapshot=replace(self.snapshot, payload=damaged))
                else:
                    events = list(self.events)
                    events[index] = replace(events[index], payload=damaged)
                    result = self.run_case(events=tuple(events))
                self.assert_isolated(result, 'invalid_bytes')

    def test_interruption_and_final_mismatch_do_not_publish(self):
        for step in (0, 1, 2, 3):
            self.assert_isolated(self.run_case(interrupt_after=step), 'interrupted')
        self.assert_isolated(self.run_case(expected=12), 'digest_mismatch')

    def test_bounded_inputs_and_reducer_failures(self):
        for kwargs in ({'max_events': 1}, {'max_bytes': 3}, {'max_events': True},
                       {'interrupt_after': -1}):
            self.assert_isolated(self.run_case(**kwargs), 'invalid_input')
        self.assert_isolated(self.run_case(target=3), 'invalid_input')
        self.assert_isolated(self.run_case(snapshot=replace(self.snapshot, payload=blob(b'x'))),
                             'reducer_failed')
        self.assert_isolated(observe(self.snapshot, self.events, 6, 11, self.prior,
                                     lambda value, data: []), 'reducer_failed')


if __name__ == '__main__':
    unittest.main()
