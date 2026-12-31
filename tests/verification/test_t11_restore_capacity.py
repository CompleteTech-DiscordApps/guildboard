"""Synthetic destination capacity estimation for restore rehearsals."""

import unittest

from scripts.verification.t11_restore_capacity import Allocation, Volume, estimate


class RestoreCapacityTest(unittest.TestCase):
    def test_same_volume_download_and_extraction_overlap(self):
        result = estimate(
            [Volume('restore', ('/restore',), 100, 10)],
            [Allocation('archive', '/restore', 40, 0, 3, 'download'),
             Allocation('expanded', 'restore', 55, 2, 5, 'expanded')],
        )
        self.assertEqual(result.status, 'shortfall')
        self.assertEqual(result.volumes[0]['peak_known_bytes'], 95)
        self.assertEqual(result.volumes[0]['available_bytes'], 90)
        self.assertEqual(result.first_shortfall,
                         {'phase': 2, 'volume': 'restore', 'shortfall_bytes': 5})

    def test_separate_staging_volumes_are_not_added_together(self):
        result = estimate(
            [Volume('stage', ('/stage',), 100, 0), Volume('target', ('/target',), 80, 0)],
            [Allocation('download', '/stage', 90, 0, 4, 'download'),
             Allocation('restore', '/target', 70, 2, 5, 'restored')],
        )
        self.assertEqual(result.status, 'fits')
        self.assertEqual([item['peak_known_bytes'] for item in result.volumes], [90, 70])
        self.assertIsNone(result.first_shortfall)

    def test_source_backup_staging_is_outside_destination_calculation(self):
        result = estimate(
            [Volume('source', ('/source',), 10, 0), Volume('target', ('/target',), 100, 0)],
            [Allocation('backup-stage', '/source', 10_000, 0, 5,
                        'source_backup_staging'),
             Allocation('restored', '/target', 70, 1, 4, 'restored')],
        )
        self.assertEqual(result.status, 'fits')
        self.assertEqual([item['peak_known_bytes'] for item in result.volumes], [0, 70])

    def test_previous_state_retained_through_verification_then_cleaned(self):
        volume = Volume('target', ('/target',), 100, 0)
        before_cleanup = [
            Allocation('new', '/target', 45, 1, 7, 'restored'),
            Allocation('previous', '/target', 40, 0, 8, 'previous_state', True),
        ]
        result = estimate([volume], before_cleanup, verified_at=6)
        self.assertEqual(result.volumes[0]['peak_known_bytes'], 85)
        self.assertEqual(result.status, 'fits')
        self.assertEqual(estimate(
            [volume], [before_cleanup[0],
                       Allocation('previous', '/target', 40, 0, 6, 'previous_state')],
            verified_at=6,
        ).volumes[0]['peak_known_bytes'], 85)
        with self.assertRaises(ValueError):
            estimate([volume], [before_cleanup[1]], verified_at=8)

    def test_unknown_expansion_does_not_become_zero_or_pass(self):
        result = estimate(
            [Volume('target', ('/target',), 100, 10)],
            [Allocation('expanded', '/target', None, 1, 3, 'expanded')],
        )
        self.assertEqual(result.status, 'unknown')
        self.assertEqual(result.volumes[0]['unknown_phases'], (1, 2))
        self.assertEqual(result.volumes[0]['peak_known_bytes'], 0)

    def test_deterministic_for_input_permutations(self):
        volumes = [Volume('b', ('/b',), 30, 2), Volume('a', ('/a',), 50, 5)]
        allocations = [Allocation('x', '/a', 20, 1, 4, 'download'),
                       Allocation('y', 'a', 20, 2, 5, 'expanded'),
                       Allocation('z', '/b', 40, 2, 4, 'replay')]
        expected = estimate(volumes, allocations)
        self.assertEqual(estimate(list(reversed(volumes)), list(reversed(allocations))), expected)

    def test_first_shortfall_is_chronological_then_volume_sorted(self):
        result = estimate(
            [Volume('z', (), 10, 0), Volume('a', (), 10, 0)],
            [Allocation('later', 'a', 11, 5, 8, 'restored'),
             Allocation('early', 'z', 11, 2, 4, 'restored')],
        )
        self.assertEqual(result.first_shortfall,
                         {'phase': 2, 'volume': 'z', 'shortfall_bytes': 1})

    def test_invalid_records_are_rejected_without_echoing_values(self):
        volume = Volume('target', ('/target',), 100, 10)
        invalid = [
            Allocation('payload-marker', '/missing', 1, 0, 1, 'download'),
            Allocation('payload-marker', '/target', True, 0, 1, 'download'),
            Allocation('payload-marker', '/target', -1, 0, 1, 'download'),
            Allocation('payload-marker', '/target', 1, 2, 2, 'download'),
            Allocation('payload-marker', '/target', 1, 0, 1, 'other'),
            Allocation('payload-marker', '/target', 1, 0, 1, 'download', True),
        ]
        for record in invalid:
            with self.subTest(record=record), self.assertRaisesRegex(ValueError, 'invalid capacity input') as error:
                estimate([volume], [record], verified_at=1)
            self.assertNotIn('payload-marker', str(error.exception))
        with self.assertRaises(ValueError):
            estimate([volume, volume], [])
        with self.assertRaises(ValueError):
            estimate([Volume('target', ('/target',), 10, 11)], [])


if __name__ == '__main__':
    unittest.main()
