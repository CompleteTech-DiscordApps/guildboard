"""Fixture eligibility tests; these do not exercise a product transport."""
import unittest

from scripts.verification.t12_reconnect_trial import assess


def board(capture_id='capture', revision=12, digest='board-hash', accepted=('op-a', 'op-b')):
    return {
        'capture_id': capture_id,
        'board_id': 'board-1',
        'lineage_id': 'lineage-1',
        'revision': revision,
        'digest': digest,
        'accepted_operation_ids': accepted,
    }


def capture(capture_id, board_state=None, drafts=('draft-1',)):
    return {
        'board': board_state or board(capture_id=capture_id),
        'drafts': tuple({'draft_id': item, 'accepted': False} for item in drafts),
    }


def sample(missed=499, latency=2400):
    expected = board('independent-expected')
    before_board = board('before-interruption', revision=10, digest='pre-hash', accepted=('op-a',))
    return {
        'offline_seconds': 30,
        'missed_operations': missed,
        'transport_restored_ms': 10000,
        'connected_status_ms': 10000 + latency,
        'convergence_confirmed_ms': 10000 + latency,
        'expected_board': expected,
        'before': capture('before-observer', before_board),
        'after': capture('after-observer', board('after-observer')),
        'acknowledged_operation_ids': ('op-a', 'op-b'),
    }


class ReconnectTrial(unittest.TestCase):
    def test_499_and_500_missed_operations_are_in_the_timing_cohort(self):
        for missed in (499, 500):
            with self.subTest(missed=missed):
                result = assess(sample(missed=missed))
                self.assertTrue(result['timing_sample_eligible'])
                self.assertEqual(result['latency_ms'], 2400)
                self.assertEqual(result['evidence_class'], 'fixture')

    def test_501_is_outside_timing_cohort_but_integrity_failures_stay_visible(self):
        case = sample(missed=501)
        case['before'] = capture('before-observer', board('before-interruption'), ('draft-lost',))
        case['after'] = capture('after-observer', board('after-observer'), ())
        case['acknowledged_operation_ids'] = ('op-a', 'op-b', 'op-missing')
        result = assess(case)
        self.assertFalse(result['timing_sample_eligible'])
        self.assertIn('missed_operations_above_matrix_ceiling', result['eligibility_findings'])
        self.assertEqual(result['draft_loss'], ['draft-lost'])
        self.assertEqual(result['false_acknowledgements'], ['op-missing'])
        self.assertIn('acknowledged_operation_not_accepted', result['integrity_findings'])
        self.assertIn('unaccepted_draft_lost', result['integrity_findings'])

    def test_premature_connected_status_fails_convergence_integrity(self):
        case = sample()
        case['connected_status_ms'] = 11000
        case['convergence_confirmed_ms'] = 12400
        result = assess(case)
        self.assertFalse(result['timing_sample_eligible'])
        self.assertIn('connected_before_convergence', result['integrity_findings'])

    def test_retained_unaccepted_draft_survives_and_loss_remains_visible(self):
        case = sample()
        case['before'] = capture('before-observer', board('before-interruption'), ('keep-me', 'lose-me'))
        case['after'] = capture('after-observer', board('after-observer'), ('keep-me',))
        result = assess(case)
        self.assertEqual(result['draft_loss'], ['lose-me'])
        self.assertIn('unaccepted_draft_lost', result['integrity_findings'])
        self.assertFalse(result['timing_sample_eligible'])

    def test_matching_revision_does_not_hide_stale_board_content(self):
        case = sample()
        case['after'] = capture(
            'after-observer', board('after-observer', revision=12, digest='stale-hash'))
        result = assess(case)
        self.assertIn('stale_board_with_matching_revision', result['integrity_findings'])
        self.assertIn('accepted_board_not_converged', result['integrity_findings'])
        self.assertFalse(result['timing_sample_eligible'])

    def test_capture_identity_and_lineage_are_checked(self):
        case = sample()
        repeated = board('independent-expected')
        case['after'] = capture('after-observer', repeated)
        result = assess(case)
        self.assertIn('capture_ids_not_independent', result['integrity_findings'])
        case = sample()
        wrong_lineage = board('after-observer')
        wrong_lineage['lineage_id'] = 'other-lineage'
        case['after'] = capture('after-observer', wrong_lineage)
        self.assertIn('board_scope_or_lineage_mismatch', assess(case)['integrity_findings'])

    def test_invalid_inputs_are_not_eligible(self):
        for case in (None, {}, sample(missed=True)):
            with self.subTest(case=case):
                result = assess(case)
                self.assertFalse(result['timing_sample_eligible'])
                self.assertIn('invalid_input', result['eligibility_findings'])


if __name__ == '__main__':
    unittest.main()
