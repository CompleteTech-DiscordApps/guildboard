"""Synthetic byte-range accounting for snapshot transfer observations."""
import hashlib
import unittest
from dataclasses import replace

from scripts.verification.t4_transfer_inventory import (
    RangeObservation,
    RecoverySnapshotHeaderV1,
    observe_transfer,
)


def header(data=b'abcdef'):
    return RecoverySnapshotHeaderV1(
        version=1,
        type='recovery.snapshot.header',
        requestId='request-1',
        boardId='board-1',
        lineageId='lineage-1',
        snapshotId='snapshot-1',
        schemaVersion=1,
        view='full',
        revision='8',
        policyGeneration='3',
        contentDigest=hashlib.sha256(data).hexdigest(),
        totalBytes=len(data),
        chunkCount=2,
        assetCount=0,
        assetManifestDigest='a' * 64,
    )


def observation(start, data, **overrides):
    fields = dict(
        requestId='request-1', boardId='board-1', lineageId='lineage-1',
        snapshotId='snapshot-1', view='full', revision='8',
        policyGeneration='3', start=start, data=data,
    )
    fields.update(overrides)
    return RangeObservation(**fields)


class TransferInventory(unittest.TestCase):
    def test_reversed_arrival_and_exact_duplicate_do_not_double_count(self):
        result = observe_transfer(header(), (
            observation(3, b'def'), observation(0, b'abc'), observation(0, b'abc'),
        ), current_policy_generation='3')
        self.assertEqual(result['status'], 'complete')
        self.assertEqual(result['coveredBytes'], 6)
        self.assertEqual(result['duplicateRanges'], 1)

    def test_truncated_final_range_reports_missing_coverage(self):
        result = observe_transfer(header(), (
            observation(0, b'abc'), observation(3, b'de'),
        ), current_policy_generation='3')
        self.assertEqual(result['status'], 'incomplete')
        self.assertEqual(result['missingRanges'], ((5, 6),))

    def test_same_overlap_is_counted_once_but_conflicting_overlap_fails(self):
        consistent = observe_transfer(header(), (
            observation(0, b'abcd'), observation(2, b'cd'), observation(4, b'ef'),
        ), current_policy_generation='3')
        self.assertEqual(consistent['status'], 'complete')
        self.assertEqual(consistent['coveredBytes'], 6)
        conflicting = observe_transfer(header(), (
            observation(0, b'abcd'), observation(2, b'XXef'),
        ), current_policy_generation='3')
        self.assertEqual(conflicting['status'], 'contradictory_overlap')

    def test_digest_disagreement_is_separate_from_missing_coverage(self):
        changed = replace(header(), contentDigest='0' * 64)
        complete = observe_transfer(changed, (observation(0, b'abc'),
                                               observation(3, b'def')),
                                    current_policy_generation='3')
        self.assertEqual(complete['status'], 'digest_mismatch')
        missing = observe_transfer(changed, (observation(0, b'abc'),),
                                   current_policy_generation='3')
        self.assertEqual(missing['status'], 'incomplete')
        self.assertEqual(missing['digestStatus'], 'not_checked')

    def test_observations_must_match_exact_header_identity(self):
        for field, value in (('requestId', 'request-2'), ('boardId', 'board-2'),
                             ('lineageId', 'lineage-2'), ('snapshotId', 'snapshot-2'),
                             ('view', 'projected'), ('revision', '9'),
                             ('policyGeneration', '4')):
            with self.subTest(field=field):
                bad = observation(0, b'abcdef', **{field: value})
                result = observe_transfer(header(), (bad,), current_policy_generation='3')
                self.assertEqual(result['status'], 'scope_mismatch')

    def test_mixed_requests_cannot_be_combined_into_coverage(self):
        result = observe_transfer(header(), (
            observation(0, b'abc'),
            observation(3, b'def', requestId='request-from-another-transfer'),
        ), current_policy_generation='3')
        self.assertEqual(result['status'], 'scope_mismatch')
        self.assertEqual(result['coveredBytes'], 0)

    def test_policy_change_at_completion_prevents_complete_result(self):
        result = observe_transfer(header(), (observation(0, b'abc'),
                                             observation(3, b'def')),
                                  current_policy_generation='4')
        self.assertEqual(result['status'], 'policy_stale')
        self.assertEqual(result['coveredBytes'], 6)

    def test_bounds_are_checked_before_coverage_buffer_allocation(self):
        oversized = replace(header(), totalBytes=1024 * 1024 + 1)
        result = observe_transfer(oversized, (), current_policy_generation='3')
        self.assertEqual(result['status'], 'invalid_input')
        too_many = (observation(0, b''),) * 4097
        result = observe_transfer(header(), too_many, current_policy_generation='3')
        self.assertEqual(result['status'], 'invalid_input')


if __name__ == '__main__':
    unittest.main()
