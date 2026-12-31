"""Bounded synthetic snapshot page assembly before the existing reducer fixture."""
import hashlib
import unittest
from unittest.mock import Mock

from scripts.verification.t12_snapshot_observations import Event
from scripts.verification.t12_snapshot_pages import (
    SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
)


SCOPE = ('guild-a', 'board-a', 'lineage-a', 8)
PRIOR = 91
PAYLOAD = b'10'


def identity(scope=SCOPE):
    return SnapshotIdentity(*scope)


def page(offset, data, scope=SCOPE):
    return SnapshotPage(identity(scope), offset, data)


def reducer(value, data):
    number = int(data.decode('ascii'))
    return number if value is None else value + number


class SnapshotPages(unittest.TestCase):
    def assembler(self, payload=PAYLOAD, scope=SCOPE):
        return SnapshotPageAssembler(identity(scope), len(payload),
                                     hashlib.sha256(payload).hexdigest())

    def observe(self, assembler, events=(), expected=11, prior=PRIOR, reducer_fn=reducer):
        return observe_pages(assembler, events, assembler.identity.revision + len(events),
                             expected, prior, reducer_fn)

    def assert_unchanged(self, result, status):
        self.assertEqual(result, {'evidenceClass': 'fixture', 'status': status,
                                  'visible': PRIOR})

    def test_reversed_delivery_and_short_final_page_promote_only_complete_snapshot(self):
        events = (Event(*SCOPE[:3], 9, _blob(b'3')),
                  Event(*SCOPE[:3], 10, _blob(b'-2')))
        assembler = self.assembler()
        calls = Mock(side_effect=reducer)
        self.assertEqual(assembler.add(page(1, PAYLOAD[1:])), 'accepted')
        before = self.observe(assembler, events, reducer_fn=calls)
        self.assert_unchanged(before, 'incomplete')
        calls.assert_not_called()
        self.assertEqual(assembler.add(page(0, PAYLOAD[:1])), 'accepted')
        result = self.observe(assembler, events, reducer_fn=calls)
        self.assertEqual((result['status'], result['visible']), ('promoted', 11))
        self.assertEqual(calls.call_count, 3)

    def test_identical_duplicate_does_not_count_bytes_twice(self):
        assembler = self.assembler()
        self.assertEqual(assembler.add(page(0, b'1')), 'accepted')
        self.assertEqual(assembler.received_bytes, 1)
        self.assertEqual(assembler.add(page(0, b'1')), 'duplicate')
        self.assertEqual(assembler.received_bytes, 1)
        self.assertEqual(assembler.add(page(1, b'0')), 'accepted')
        self.assertEqual(assembler.received_bytes, len(PAYLOAD))
        self.assertEqual(assembler.received_ranges, ((0, len(PAYLOAD)),))

    def test_touching_intervals_merge_and_short_final_page_is_valid(self):
        payload = b'abcdef'
        assembler = self.assembler(payload)
        self.assertEqual(assembler.add(page(0, b'ab')), 'accepted')
        self.assertEqual(assembler.add(page(2, b'cde')), 'accepted')
        self.assertEqual(assembler.add(page(5, b'f')), 'accepted')
        self.assertEqual(assembler.received_ranges, ((0, 6),))
        self.assertEqual(assembler.assembled_bytes, payload)

    def test_identical_partial_overlap_is_counted_once_and_conflict_rejected(self):
        payload = b'10+3-2'
        assembler = self.assembler(payload)
        self.assertEqual(assembler.add(page(0, b'10+3')), 'accepted')
        self.assertEqual(assembler.add(page(2, b'+3-2')), 'accepted')
        self.assertEqual(assembler.received_bytes, len(payload))
        self.assertEqual(assembler.add(page(2, b'X3-2')), 'overlap_conflict')
        self.assertEqual(assembler.assembled_bytes, payload)
        self.assertEqual(assembler.received_bytes, len(payload))

    def test_wrong_identity_including_new_lineage_same_revision_is_rejected(self):
        for changed in (('guild-b', 'board-a', 'lineage-a', 8),
                        ('guild-a', 'board-b', 'lineage-a', 8),
                        ('guild-a', 'board-a', 'lineage-b', 8),
                        ('guild-a', 'board-a', 'lineage-a', 9)):
            with self.subTest(changed=changed):
                assembler = self.assembler()
                self.assertEqual(assembler.add(page(0, b'10', changed)), 'scope_mismatch')
                self.assertEqual(assembler.received_bytes, 0)

    def test_zero_progress_and_oversized_declarations_are_rejected(self):
        assembler = self.assembler()
        self.assertEqual(assembler.add(page(0, b'')), 'zero_progress')
        self.assertEqual(assembler.received_bytes, 0)
        self.assertEqual(SnapshotPageAssembler(identity(), 65537, '0' * 64).status,
                         'invalid_declaration')
        self.assertEqual(SnapshotPageAssembler(identity(), 0, hashlib.sha256(b'').hexdigest()).status,
                         'invalid_declaration')
        self.assertEqual(assembler.add(page(len(PAYLOAD), b'x')), 'out_of_bounds')

    def test_complete_transfer_with_bad_digest_never_calls_reducer(self):
        assembler = SnapshotPageAssembler(identity(), len(PAYLOAD), '0' * 64)
        self.assertEqual(assembler.add(page(0, PAYLOAD)), 'accepted')
        calls = Mock(side_effect=reducer)
        self.assert_unchanged(self.observe(assembler, reducer_fn=calls), 'digest_mismatch')
        calls.assert_not_called()

    def test_cancellation_discards_partial_bytes_and_prevents_reducer(self):
        assembler = self.assembler()
        self.assertEqual(assembler.add(page(0, b'1')), 'accepted')
        assembler.cancel()
        self.assertEqual(assembler.received_bytes, 0)
        self.assertEqual(assembler.received_ranges, ())
        calls = Mock(side_effect=reducer)
        self.assert_unchanged(self.observe(assembler, reducer_fn=calls), 'cancelled')
        calls.assert_not_called()
        self.assertEqual(assembler.add(page(1, b'0')), 'cancelled')

    def test_invalid_page_does_not_change_existing_visible_value(self):
        assembler = self.assembler()
        self.assertEqual(assembler.add(page(0, PAYLOAD)), 'accepted')
        result = self.observe(assembler, expected=12)
        self.assert_unchanged(result, 'digest_mismatch')


def _blob(data):
    from scripts.verification.t12_snapshot_observations import Blob
    return Blob(data, len(data), hashlib.sha256(data).hexdigest())


if __name__ == '__main__':
    unittest.main()
