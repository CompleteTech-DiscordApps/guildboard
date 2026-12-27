import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
TRANSITIONS = (
    ('DEC-0116', 'packages/collaboration/src/sequencer.ts', '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6', '3f8043b2eb972677f2d4ef81abc5523fd70770914919c0c171eaaec1b2a64ac1'),
    ('DEC-0117', 'packages/collaboration/test/sequencer.test.ts', None, 'ee35d924af7aaa50ca89a880a1e85e0304198f2f216366437a103c5b9f0c202a'),
    ('DEC-0118', 'packages/collaboration/test/wiring.test.ts', '242d4c90818e96ce292b4ea70dbf1678418f804025759939a3d6b05839f22a0c', 'd6e14da2adc6d54b648e2624599ffda1b6389055f26578256c642ffda7313995'),
)


class SequencerRecordsTests(unittest.TestCase):
    def test_sequencer_decisions_belong_to_one_boundary_each(self):
        records = json.loads((ROOT / 'docs/architecture-controls/decisions.json').read_text())['records']
        for decision_id, path, _, _ in TRANSITIONS:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_sequencer_transitions_are_recorded(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        for decision_id, path, old, new in TRANSITIONS:
            with self.subTest(path=path):
                current = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), current)
                matches = [r for r in records if r['id'] == decision_id and r['revision'] == 1]
                self.assertEqual(len(matches), 1)
                record = matches[0]
                self.assertEqual((record['boundary'], record['old_sha256'], record['new_sha256']), (path, old, new))
                self.assertIn('docs/adr/0200-realtime-protocol-and-contracts.md', record['controls'])
                self.assertIn('packages/collaboration/test/sequencer.test.ts', record['test_evidence'])
                self.assertIn('tests/architecture-controls/test_sequencer_records.py', record['test_evidence'])


if __name__ == '__main__':
    unittest.main()
