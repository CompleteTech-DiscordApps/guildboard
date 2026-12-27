import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'

TRANSITIONS = (
    (
        'DEC-0047',
        2,
        'packages/contracts/src/element.ts',
        '8e609bb71c20b858c77f0e9f90bb1319db8477b13f9f965f1a1e18524bf50881',
        '4903d44e51a8163ba62dbbe899765925404833e151dff46c00d4b9ce24992aef',
    ),
    (
        'DEC-0048',
        2,
        'packages/contracts/src/index.ts',
        'b906c92ddcaee5df994ddda57a79aa7db55ec9c4aa9186a5776c919c22301cf1',
        '916fe165c193b0a276b87288657ff1448f70fe308bde820adf68f2e308a53c44',
    ),
    (
        'DEC-0094',
        1,
        'packages/contracts/src/version.ts',
        None,
        '2d1cc3f6635a5a206f76ca2eeac33bc6dda01bbdff63731cc16485ecb9478628',
    ),
    (
        'DEC-0095',
        2,
        'packages/contracts/test/element.test.mjs',
        '62db7052489f2c5251021b8d2969698e5524185496c71d57f77fc8b6edaa46bf',
        '96c3cc3c94da66932353bbf36c1fec97982a715377fd1c53f3fa021f63cf0874',
    ),
)


class ElementContractsDecisionTests(unittest.TestCase):
    def test_element_decision_ids_are_reserved_for_their_boundaries(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        reserved = [
            ('DEC-0088', 'packages/contracts/src/modes.ts'),
            ('DEC-0089', 'packages/contracts/test/modes.test.mjs'),
            ('DEC-0090', 'packages/config/README.md'),
            ('DEC-0091', 'packages/config/src/index.ts'),
            ('DEC-0092', 'packages/config/test/config.test.ts'),
            ('DEC-0093', 'packages/config/test/service-profiles.test.ts'),
            *((decision_id, path) for decision_id, _, path, _, _ in TRANSITIONS),
        ]
        for decision_id, path in reserved:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_element_records_preserve_database_ids_and_baseline(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))
        for number in range(69, 88):
            decision_id = f'DEC-{number:04d}'
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(len(boundaries), 1)
                boundary = boundaries.pop()
                self.assertTrue(boundary.startswith('database/'))
                self.assertIn(boundary, baseline)

    def test_index_transition_chains_from_ephemeral_record(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        ephemeral = next(r for r in records if (r['id'], r['revision']) == ('DEC-0067', 1))
        merged = next(r for r in records if (r['id'], r['revision']) == ('DEC-0048', 2))
        self.assertEqual(ephemeral['boundary'], 'packages/contracts/src/index.ts')
        self.assertEqual(merged['old_sha256'], ephemeral['new_sha256'])
        self.assertIn('packages/contracts/test/ephemeral.test.mjs', merged['test_evidence'])

    def test_element_v1_boundary_transitions(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision_id, revision, path, old, new in TRANSITIONS:
            with self.subTest(path=path):
                current = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), current)
                matches = [
                    r
                    for r in records
                    if r['boundary'] == path
                    and r['old_sha256'] == old
                    and r['new_sha256'] == new
                ]
                self.assertEqual(len(matches), 1)
                self.assertEqual((matches[0]['id'], matches[0]['revision']), (decision_id, revision))
                self.assertIn('docs/adr/0201-canvas-schema-adapter-undo.md', matches[0]['controls'])
                self.assertIn('packages/contracts/test/element.test.mjs', matches[0]['test_evidence'])
                self.assertIn(
                    'tests/architecture-controls/test_element_records.py',
                    matches[0]['test_evidence'],
                )


if __name__ == '__main__':
    unittest.main()
