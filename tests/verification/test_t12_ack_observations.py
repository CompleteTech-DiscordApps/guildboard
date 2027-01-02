"""Synthetic ACK and recovery set comparisons, not runtime delivery proof."""
import unittest

from scripts.verification.t12_ack_observations import OperationIdentity, observe


class AckObservationTests(unittest.TestCase):
    def identity(self, actor='actor-a', operation='op-1'):
        return OperationIdentity('guild-1', 'board-1', 'lineage-1', actor, operation)

    def test_repeated_ack_observations_are_one_identity(self):
        item = self.identity()
        result = observe(
            [item], [item], [item, item], [item],
        )
        self.assertEqual(result['committed_never_handed_off'], ())
        self.assertEqual(result['handed_off_but_unseen'], ())
        self.assertEqual(result['acknowledged_but_absent_after_restart'], ())
        self.assertEqual(result['sender_without_handoff'], ())

    def test_sender_observation_without_handoff_is_reported(self):
        item = self.identity()
        result = observe([item], [], [item], [item])
        self.assertEqual(result['sender_without_handoff'], (item,))
        self.assertEqual(result['committed_never_handed_off'], (item,))
        self.assertEqual(result['acknowledged_but_absent_after_restart'], ())

        absent_after_restart = observe([item], [], [item], [])
        self.assertEqual(absent_after_restart['sender_without_handoff'], (item,))
        self.assertEqual(absent_after_restart['acknowledged_but_absent_after_restart'], ())

    def test_same_operation_id_from_two_actors_stays_distinct(self):
        first = self.identity(actor='actor-a', operation='shared-op')
        second = self.identity(actor='actor-b', operation='shared-op')
        result = observe([first, second], [first], [first], [first, second])
        self.assertEqual(result['committed_never_handed_off'], (second,))
        self.assertEqual(result['handed_off_but_unseen'], ())
        self.assertEqual(result['acknowledged_but_absent_after_restart'], ())

    def test_lost_delivery_with_full_recovery_is_not_acknowledged_loss(self):
        item = self.identity()
        result = observe([item], [], [], [item])
        self.assertEqual(result['committed_never_handed_off'], (item,))
        self.assertEqual(result['handed_off_but_unseen'], ())
        self.assertEqual(result['acknowledged_but_absent_after_restart'], ())

    def test_three_absence_categories_are_distinct(self):
        never_handed = self.identity(operation='never-handed')
        handed_unseen = self.identity(operation='handed-unseen')
        ack_missing = self.identity(operation='ack-missing')
        result = observe(
            [never_handed, handed_unseen, ack_missing],
            [handed_unseen, ack_missing],
            [ack_missing],
            [],
        )
        self.assertEqual(result['committed_never_handed_off'], (never_handed,))
        self.assertEqual(result['handed_off_but_unseen'], (handed_unseen,))
        self.assertEqual(result['acknowledged_but_absent_after_restart'], (ack_missing,))

    def test_incomplete_windows_suppress_only_their_absence_conclusions(self):
        committed_only = self.identity(operation='committed-only')
        handed_only = self.identity(operation='handed-only')
        acknowledged_only = self.identity(operation='ack-only')
        result = observe(
            [committed_only], [handed_only], [acknowledged_only], [],
            handoff_window_complete=False,
            sender_window_complete=False,
            recovery_window_complete=False,
        )
        self.assertIsNone(result['committed_never_handed_off'])
        self.assertIsNone(result['handed_off_but_unseen'])
        self.assertIsNone(result['acknowledged_but_absent_after_restart'])
        self.assertIsNone(result['sender_without_handoff'])

    def test_handoff_and_sender_windows_gate_independent_findings(self):
        committed_only = self.identity(operation='committed-only')
        handed_only = self.identity(operation='handed-only')
        acknowledged_only = self.identity(operation='ack-only')
        result = observe(
            [committed_only], [handed_only], [acknowledged_only], [],
            handoff_window_complete=False,
            sender_window_complete=True,
            recovery_window_complete=True,
        )
        self.assertIsNone(result['committed_never_handed_off'])
        self.assertIsNone(result['sender_without_handoff'])
        self.assertEqual(result['handed_off_but_unseen'], (handed_only,))
        self.assertIsNone(result['acknowledged_but_absent_after_restart'])


if __name__ == '__main__':
    unittest.main()
