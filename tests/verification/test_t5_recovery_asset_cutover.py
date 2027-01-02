"""Synthetic asset-set recovery observations, not production recovery tests."""
import hashlib
import unittest
from dataclasses import replace

from scripts.verification.t5_recovery_asset_cutover import (
    Asset, Change, Event, Snapshot, observe,
)


def asset(asset_id, data, *, guild='guild', board='board', validated=True,
          finalized=True):
    return Asset(guild, board, asset_id, data, len(data),
                 hashlib.sha256(data).hexdigest(), validated, finalized)


class RecoveryAssetCutoverTest(unittest.TestCase):
    def setUp(self):
        self.snapshot = Snapshot('guild', 'board', 'lineage', 4,
                                 (('left', 'shared'), ('right', 'shared')))
        self.events = (
            Event('guild', 'board', 'lineage', 5,
                  (Change('remove', 'left'), Change('add', 'tail', 'new'))),
            Event('guild', 'board', 'lineage', 6,
                  (Change('replace', 'right', 'replacement'), Change('remove', 'tail'))),
        )
        self.catalog = (asset('shared', b'base'), asset('new', b'new bytes'),
                        asset('replacement', b'final bytes'))
        self.expected = (('right', 'replacement'),)
        self.prior = {'revision': 3, 'visible': 'old projection'}

    def run_case(self, *, snapshot=None, events=None, target=6, expected=None,
                 catalog=None, **kwargs):
        return observe(snapshot or self.snapshot,
                       self.events if events is None else events,
                       target, self.expected if expected is None else expected,
                       self.catalog if catalog is None else catalog,
                       self.prior, **kwargs)

    def assert_failure_is_atomic(self, result, status):
        self.assertEqual(result, {'evidenceClass': 'fixture', 'status': status,
                                  'visible': self.prior})

    def test_add_replace_remove_and_shared_reference_lifetime(self):
        # The shared asset remains required after removing just one of its two
        # references, then disappears from reachability after the final use.
        first = (Event('guild', 'board', 'lineage', 5,
                       (Change('remove', 'left'),)),)
        still_shared = self.run_case(events=first, target=5,
                                     expected=(('right', 'shared'),))
        self.assertEqual(still_shared['status'], 'promoted')
        self.assertEqual(still_shared['visible'], (('right', 'shared'),))
        final = self.run_case()
        self.assertEqual(final['status'], 'promoted')
        self.assertEqual(final['visible'], self.expected)

    def test_missing_tail_only_asset_and_cross_board_id(self):
        self.assert_failure_is_atomic(
            self.run_case(catalog=(self.catalog[0], self.catalog[2])), 'missing_asset')
        foreign = (asset('shared', b'base', board='other-board'),
                   self.catalog[1], self.catalog[2])
        self.assert_failure_is_atomic(self.run_case(catalog=foreign), 'missing_asset')

    def test_wrong_bytes_validation_and_finalization_fail_closed(self):
        wrong = replace(self.catalog[2], data=b'wrong bytes')
        self.assert_failure_is_atomic(
            self.run_case(catalog=(self.catalog[0], self.catalog[1], wrong)), 'invalid_asset')
        for bad in (replace(self.catalog[1], validated=False),
                    replace(self.catalog[1], finalized=False)):
            with self.subTest(asset=bad):
                self.assert_failure_is_atomic(
                    self.run_case(catalog=(self.catalog[0], bad, self.catalog[2])),
                    'invalid_asset')

    def test_late_failure_keeps_prior_projection(self):
        late = Event('guild', 'board', 'lineage', 6,
                     (Change('replace', 'right', 'absent'),))
        self.assert_failure_is_atomic(
            self.run_case(events=(self.events[0], late), catalog=self.catalog[:2]),
            'missing_asset')

    def test_newer_event_outside_requested_cut_is_not_applied(self):
        at_cut = (Event('guild', 'board', 'lineage', 5,
                        (Change('remove', 'left'), Change('add', 'new-ref', 'new'))),)
        outside = Event('foreign', 'scope', 'ignored', 6,
                        (Change('remove', 'right'),))
        result = self.run_case(events=(*at_cut, outside), target=5,
                               expected=(('right', 'shared'), ('new-ref', 'new')))
        self.assertEqual(result['status'], 'promoted')
        self.assertEqual(result['visible'], (('new-ref', 'new'), ('right', 'shared')))

    def test_gap_scope_and_reference_mismatch_do_not_promote(self):
        self.assert_failure_is_atomic(self.run_case(events=(self.events[1],)), 'invalid_tail')
        foreign = replace(self.events[0], board='other-board')
        self.assert_failure_is_atomic(
            self.run_case(events=(foreign, self.events[1])), 'scope_mismatch')
        self.assert_failure_is_atomic(self.run_case(expected=()), 'reference_mismatch')

    def test_non_integer_revisions_are_rejected_inside_and_after_cut(self):
        malformed_tail = replace(self.events[0], revision='5')
        self.assert_failure_is_atomic(
            self.run_case(events=(self.events[0], malformed_tail), target=5),
            'invalid_event')

        malformed_after_cut = replace(self.events[0], revision='5')
        self.assert_failure_is_atomic(
            self.run_case(events=(malformed_after_cut,), target=4), 'invalid_event')

    def test_bounds_and_malformed_changes(self):
        self.assert_failure_is_atomic(self.run_case(max_events=1), 'invalid_input')
        self.assert_failure_is_atomic(self.run_case(max_bytes=4), 'invalid_input')
        broken = replace(self.events[0], changes=(Change('remove', 'missing-ref'),))
        self.assert_failure_is_atomic(
            self.run_case(events=(broken, self.events[1])), 'invalid_event')


if __name__ == '__main__':
    unittest.main()
