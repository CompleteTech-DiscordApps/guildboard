"""Bounded synthetic fixture observations; these do not prove product recovery."""
import hashlib
import unittest
from dataclasses import replace

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe


def blob(data):
    return Blob(data, len(data), hashlib.sha256(data).hexdigest())


class SnapshotPreflight(unittest.TestCase):
    def setUp(self):
        self.prior = -71
        self.snapshot = Snapshot('guild', 'board', 'lineage', 10, blob(b'\x07' + bytes(511)))
        self.events = tuple(
            Event('guild', 'board', 'lineage', 11 + i,
                  blob(bytes([(i * 17 + 3) % 251]) + bytes(507)))
            for i in range(128)
        )
        self.inputs = [self.snapshot.payload.data] + [e.payload.data for e in self.events]
        # Polynomial expansion, independent of the reducer's iterative computation.
        self.expected = sum(data[0] * pow(31, 128 - i, 1000003)
                            for i, data in enumerate(self.inputs)) % 1000003
        self.calls = []

    def reducer(self, value, data):
        self.calls.append(data)
        return ((0 if value is None else value) * 31 + data[0]) % 1000003

    def observe(self, snapshot=None, events=None, target=138, **kwargs):
        return observe(self.snapshot if snapshot is None else snapshot,
                       self.events if events is None else events, target,
                       self.expected, self.prior, self.reducer, **kwargs)

    def assert_result(self, result, status, visible):
        self.assertEqual(result, {'status': status, 'visible': visible,
                                  'evidenceClass': 'fixture'})

    def test_exact_limits_and_order(self):
        self.assertEqual(len(self.events), 128)
        self.assertEqual(sum(map(len, self.inputs)), 65536)
        self.assertNotEqual(self.inputs[1], self.inputs[2])
        self.assert_result(self.observe(), 'promoted', self.expected)
        self.assertEqual(self.calls, self.inputs)

    def test_excess_event_and_byte_rejected_before_reduction(self):
        extra = Event('guild', 'board', 'lineage', 139, blob(b''))
        self.assert_result(self.observe(events=(*self.events, extra), target=139),
                           'invalid_input', self.prior)
        self.assertEqual(self.calls, [])
        larger = replace(self.events[-1], payload=blob(self.events[-1].payload.data + b'x'))
        self.assert_result(self.observe(events=(*self.events[:-1], larger)),
                           'invalid_input', self.prior)
        self.assertEqual(self.calls, [])

    def test_last_blob_metadata_corruption_precedes_all_reduction(self):
        last = self.events[-1]
        for damaged in (replace(last.payload, length=last.payload.length + 1),
                        replace(last.payload, digest='0' * 64)):
            with self.subTest(damaged=damaged):
                self.calls.clear()
                events = (*self.events[:-1], replace(last, payload=damaged))
                self.assert_result(self.observe(events=events), 'invalid_bytes', self.prior)
                self.assertEqual(self.calls, [])

    def test_interrupt_after_final_reduction_then_replay(self):
        self.assert_result(self.observe(interrupt_after=129), 'interrupted', self.prior)
        self.assertEqual(self.calls, self.inputs)
        self.calls.clear()
        self.assert_result(self.observe(), 'promoted', self.expected)
        self.assertEqual(self.calls, self.inputs)


if __name__ == '__main__':
    unittest.main()
