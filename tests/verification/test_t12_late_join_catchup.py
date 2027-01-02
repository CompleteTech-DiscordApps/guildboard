"""Synthetic moving-head catch-up diagnostics; not runtime recovery evidence."""
import unittest

from scripts.verification.t12_late_join_catchup import summarize


def row(kind, at, seq, *, board='A', participant=None, lineage='L', revision=None):
    value = {'kind': kind, 'guild': 'G', 'board': board, 'timestamp': at,
             'order': seq, 'lineage': lineage}
    if participant is not None:
        value['participant'] = participant
    if revision is not None:
        value['revision'] = revision
    return value


class LateJoinCatchupTests(unittest.TestCase):
    def trace(self):
        return [
            row('snapshot_installed', 0, 0, participant='p', revision=3),
            row('subscribed', 1, 0, participant='p'),
            row('head', 2, 0, revision=4),
            row('applied', 3, 0, participant='p', revision=4),
            row('head', 4, 0, revision=5),
            row('applied', 5, 0, participant='p', revision=5),
            row('head', 6, 0, revision=6),
            row('observation_end', 7, 0, participant='p'),
        ]

    def test_tracks_first_match_later_gap_and_unresolved_tail(self):
        report = summarize(self.trace())
        participant = report['participants'][0]
        self.assertEqual(participant['first_catchup'], {'timestamp': 3, 'order': 0})
        self.assertEqual(participant['subsequent_divergences'], [
            {'timestamp': 4, 'order': 0, 'lag': 1},
            {'timestamp': 6, 'order': 0, 'lag': 1},
        ])
        self.assertEqual(participant['maximum_revision_lag'], 1)
        self.assertEqual(participant['unresolved_tail'], 1)

    def test_equal_timestamps_use_supplied_order(self):
        rows = [row('snapshot_installed', 0, 0, participant='p', revision=3),
                row('subscribed', 1, 0, participant='p'),
                row('head', 2, 0, revision=4),
                row('applied', 2, 1, participant='p', revision=4),
                row('head', 2, 2, revision=5),
                row('observation_end', 2, 3, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['first_catchup'], {'timestamp': 2, 'order': 1})
        self.assertEqual(participant['unresolved_tail'], 1)

    def test_head_advances_while_snapshot_transfer_is_in_progress(self):
        rows = [row('snapshot_started', 0, 0, participant='p'),
                row('subscribed', 1, 0, participant='p'),
                row('head', 2, 0, revision=4),
                row('snapshot_installed', 3, 0, participant='p', revision=3),
                row('applied', 4, 0, participant='p', revision=4),
                row('observation_end', 5, 0, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['first_catchup'], {'timestamp': 4, 'order': 0})
        self.assertEqual(participant['maximum_revision_lag'], 1)
        self.assertEqual(participant['unresolved_tail'], 0)

    def test_records_after_participant_end_do_not_change_its_diagnostics(self):
        rows = self.trace() + [
            row('head', 8, 0, revision=100),
            row('applied', 8, 1, participant='p', revision=6),
            row('snapshot_installed', 10, 0, participant='q', revision=100),
            row('subscribed', 11, 0, participant='q'),
            row('head', 20, 0, revision=101),
            row('applied', 21, 0, participant='q', revision=101),
            row('observation_end', 22, 0, participant='q'),
        ]
        participants = {p['participant']: p for p in summarize(rows)['participants']}
        self.assertEqual(participants['p']['maximum_revision_lag'], 1)
        self.assertEqual(participants['p']['unresolved_tail'], 1)
        self.assertEqual(participants['q']['maximum_revision_lag'], 1)
        self.assertEqual(participants['q']['unresolved_tail'], 0)

    def test_second_board_revision_numbers_are_scoped(self):
        rows = self.trace() + [
            row('snapshot_installed', 0, 1, board='B', participant='p', revision=4),
            row('subscribed', 1, 1, board='B', participant='p'),
            row('head', 2, 1, board='B', revision=4),
            row('applied', 3, 1, board='B', participant='p', revision=4),
            row('observation_end', 4, 1, board='B', participant='p'),
        ]
        report = summarize(rows)
        self.assertEqual([(p['board'], p['maximum_revision_lag'])
                          for p in report['participants']], [('A', 1), ('B', 0)])

    def test_incomparable_lineage_and_missing_head_coverage_are_explicit(self):
        rows = [row('snapshot_installed', 0, 0, participant='p', revision=2),
                row('subscribed', 1, 0, participant='p'),
                row('head', 2, 0, lineage='other', revision=8),
                row('observation_end', 3, 0, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['coverage'], 'incomparable_lineage')
        self.assertIsNone(participant['unresolved_tail'])
        rows = [row('snapshot_installed', 0, 0, participant='p', revision=2),
                row('subscribed', 1, 0, participant='p'),
                row('observation_end', 3, 0, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['coverage'], 'missing_head')
        self.assertIsNone(participant['unresolved_tail'])
        self.assertIsNone(participant['maximum_revision_lag'])

    def test_unmeasured_lag_is_none_for_incomplete_and_incomparable_joins(self):
        rows = [row('snapshot_installed', 0, 0, participant='p', revision=2),
                row('head', 1, 0, revision=50),
                row('observation_end', 2, 0, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['coverage'], 'incomplete_join')
        self.assertIsNone(participant['maximum_revision_lag'])
        rows = [row('snapshot_installed', 0, 0, participant='p', revision=2),
                row('subscribed', 1, 0, participant='p'),
                row('head', 2, 0, lineage='other', revision=8),
                row('observation_end', 3, 0, participant='p')]
        participant = summarize(rows)['participants'][0]
        self.assertEqual(participant['coverage'], 'incomparable_lineage')
        self.assertIsNone(participant['maximum_revision_lag'])

    def test_lineage_records_and_rejoins_are_reported_independently(self):
        rows = [
            row('snapshot_installed', 0, 0, participant='p', lineage='L1', revision=1),
            row('subscribed', 1, 0, participant='p', lineage='L1'),
            row('head', 2, 0, lineage='L1', revision=2),
            row('observation_end', 3, 0, participant='p', lineage='L1'),
            row('snapshot_started', 4, 0, participant='p', lineage='L2'),
            row('subscribed', 5, 0, participant='p', lineage='L2'),
            row('snapshot_installed', 6, 0, participant='p', lineage='L2', revision=4),
            row('head', 7, 0, lineage='L2', revision=5),
            row('applied', 8, 0, participant='p', lineage='L2', revision=5),
            row('observation_end', 9, 0, participant='p', lineage='L2'),
        ]
        participants = {p['lineage']: p for p in summarize(rows)['participants']}
        self.assertEqual(set(participants), {'L1', 'L2'})
        self.assertEqual(participants['L1']['unresolved_tail'], 1)
        self.assertIsNone(participants['L1']['first_catchup'])
        self.assertEqual(participants['L2']['unresolved_tail'], 0)
        self.assertEqual(participants['L2']['first_catchup'], {'timestamp': 8, 'order': 0})

    def test_snapshot_on_other_lineage_does_not_complete_subscription(self):
        rows = [row('subscribed', 0, 0, participant='p', lineage='L1'),
                row('snapshot_installed', 1, 0, participant='p', lineage='L2', revision=5),
                row('head', 2, 0, lineage='L2', revision=5),
                row('observation_end', 3, 0, participant='p', lineage='L2')]
        participants = {p['lineage']: p for p in summarize(rows)['participants']}
        self.assertEqual(participants['L2']['coverage'], 'incomplete_join')
        self.assertIsNone(participants['L2']['first_catchup'])
        self.assertIsNone(participants['L2']['unresolved_tail'])

    def test_many_boards_keep_each_participants_head_scope(self):
        rows = []
        for number in range(120):
            board = f'B{number}'
            rows.extend([
                row('snapshot_installed', 0, 0, board=board, participant='p', revision=number),
                row('subscribed', 1, 0, board=board, participant='p'),
                row('head', 2, 0, board=board, revision=number + 1),
                row('observation_end', 3, 0, board=board, participant='p'),
            ])
        participants = summarize(rows)['participants']
        self.assertEqual(len(participants), 120)
        self.assertTrue(all(p['maximum_revision_lag'] == 1 for p in participants))

    def test_permutation_does_not_change_output(self):
        rows = self.trace()
        expected = summarize(rows)
        for permuted in (rows[::-1], [rows[i] for i in (2, 0, 4, 1, 3, 6, 5, 7)]):
            self.assertEqual(summarize(permuted), expected)

    def test_invalid_records_are_rejected(self):
        invalid_sets = [
            [dict(self.trace()[0], revision=True)],
            [dict(self.trace()[0], timestamp=-1)],
            [dict(self.trace()[0], extra='payload')],
            [self.trace()[0], dict(self.trace()[0])],
            [dict(self.trace()[0], participant='')],
            [dict(self.trace()[0], kind='unknown')],
        ]
        for records in invalid_sets:
            with self.subTest(records=records):
                with self.assertRaises(ValueError):
                    summarize(records)


if __name__ == '__main__':
    unittest.main()
