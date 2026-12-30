"""Focused tests for opaque, exact restore compatibility evidence."""

import unittest

from scripts.verification.t11_restore_compatibility import Attestation, Combo, compare


def combo(engine='sql-a', backup_format='backup-x', schema='schema-1', asset_reader='asset-r1'):
    return Combo(engine, backup_format, schema, asset_reader)


def evidence(producer, target, outcome='compatible'):
    return Attestation(producer, target, outcome)


class RestoreCompatibilityTest(unittest.TestCase):
    def test_exact_fully_observed_control_is_compatible(self):
        producer = combo()
        target = combo(engine='sql-a-reader', backup_format='reader-x',
                       schema='reader-1', asset_reader='asset-r1')
        self.assertEqual(compare(producer, target, (evidence(producer, target),)).status,
                         'compatible')

    def test_mixed_engine_family_needs_exact_pair_evidence(self):
        producer = combo(engine='engine-family-a')
        target = combo(engine='engine-family-b')
        other_target = combo(engine='engine-family-a')
        result = compare(producer, target, (evidence(producer, other_target),))
        self.assertEqual(result.status, 'missing_evidence')

    def test_changed_patch_identity_is_opaque_and_exact(self):
        producer = combo(engine='db-build-8.4.1')
        target = combo(engine='db-build-8.4.2')
        observed_target = combo(engine='db-build-8.4.1')
        result = compare(producer, target, (evidence(producer, observed_target),))
        self.assertEqual(result.status, 'missing_evidence')

    def test_older_reader_requires_its_own_observation(self):
        producer = combo(schema='schema-build-z')
        target = combo(schema='schema-build-a')
        newer_reader = combo(schema='schema-build-z')
        result = compare(producer, target, (evidence(producer, newer_reader),))
        self.assertEqual(result.status, 'missing_evidence')

    def test_partial_successes_are_not_composed_across_dimensions(self):
        producer = combo()
        target = combo(engine='sql-b', backup_format='backup-y',
                       schema='schema-2', asset_reader='asset-r2')
        observed = (
            evidence(producer, combo(engine='sql-b')),
            evidence(producer, combo(backup_format='backup-y')),
            evidence(producer, combo(schema='schema-2')),
            evidence(producer, combo(asset_reader='asset-r2')),
        )
        self.assertEqual(compare(producer, target, observed).status, 'missing_evidence')

    def test_documented_incompatibility_differs_from_missing_evidence(self):
        producer = combo()
        target = combo(backup_format='unsupported-format')
        incompatible = compare(producer, target,
                               (evidence(producer, target, 'incompatible'),))
        self.assertEqual(incompatible.status, 'incompatible')
        self.assertEqual(compare(producer, target, ()).status, 'missing_evidence')

    def test_contradictory_attestations_are_reported(self):
        producer = combo()
        target = combo()
        result = compare(producer, target, (
            evidence(producer, target, 'compatible'),
            evidence(producer, target, 'incompatible'),
        ))
        self.assertEqual(result.status, 'contradictory')
        self.assertTrue(result.contradictions)

    def test_missing_or_malformed_metadata_is_rejected(self):
        producer = combo()
        target = combo()
        with self.assertRaises(ValueError):
            compare(Combo('engine', '', 'schema', 'asset'), target, ())
        with self.assertRaises(ValueError):
            compare(producer, None, ())
        with self.assertRaises(ValueError):
            compare(producer, target, (Attestation(producer, target, 'unknown'),))
        self.assertEqual(
            compare(Combo(None, 'backup', 'schema', 'asset'), target, ()).status,
            'missing_metadata',
        )


if __name__ == '__main__':
    unittest.main()
