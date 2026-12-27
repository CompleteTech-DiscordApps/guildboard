import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'


class PresenceRecordsTests(unittest.TestCase):
    def test_merged_decision_revisions_are_unique(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        keys = [(record['id'], record['revision']) for record in records]
        self.assertEqual(len(keys), len(set(keys)))

    def test_merged_decisions_keep_one_boundary_per_id(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        boundaries = {}
        for record in records:
            decision = record['id']
            boundary = record['boundary']
            self.assertEqual(boundaries.setdefault(decision, boundary), boundary, decision)

    def test_grants_sequencing_and_presence_keep_separate_first_revisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        expected = {
            'DEC-0063': 'packages/collaboration/src/sequencer.ts',
            'DEC-0064': 'packages/collaboration/test/wiring.test.ts',
            'DEC-0114': 'packages/auth/src/grants.ts',
            'DEC-0115': 'packages/auth/test/grants.test.ts',
            'DEC-0116': 'packages/collaboration/src/sequencer.ts',
            'DEC-0117': 'packages/collaboration/test/sequencer.test.ts',
            'DEC-0118': 'packages/collaboration/test/wiring.test.ts',
            'DEC-0119': 'packages/collaboration/test/presence.test.ts',
        }
        self.assertCountEqual(
            [(r['id'], r['boundary']) for r in records
             if r['revision'] == 1 and r['boundary'] in expected.values()],
            expected.items(),
        )

    def test_presence_transitions_from_wiring(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for path, decision, revision in (
            ('packages/collaboration/src/presence.ts', 'DEC-0060', 2),
            ('packages/collaboration/test/wiring.test.ts', 'DEC-0118', 2),
            ('packages/collaboration/test/presence.test.ts', 'DEC-0119', 1),
        ):
            with self.subTest(path=path):
                digest = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), digest)
                history = {r['revision']: r for r in records if r['id'] == decision}
                record = history[revision]
                self.assertEqual(record['boundary'], path)
                previous = history[revision - 1]['new_sha256'] if revision > 1 else None
                self.assertEqual(record['old_sha256'], previous)
                self.assertIn('docs/adr/0200-realtime-protocol-and-contracts.md', record['controls'])
                evidence = path if '/test/' in path else 'packages/collaboration/test/presence.test.ts'
                self.assertIn(evidence, record['test_evidence'])
                self.assertTrue(any(r['boundary'] == path and r['new_sha256'] == digest
                                    for r in records))
