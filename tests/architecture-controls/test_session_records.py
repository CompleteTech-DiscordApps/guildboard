import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'


class SessionRecordsTests(unittest.TestCase):
    def test_session_transitions_and_evidence(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision, revision, path, digest in (
            ('DEC-0103', 2, 'apps/api/package.json',
             '5f579882944e0901446416cfc461321ff08020be4b847a4164267c17c5d923ef'),
            ('DEC-0114', 1, 'apps/api/src/session.ts',
             '5a0ec43f411cf281a45a7911e91959952b2c8d0adf1bb63cf6956a2168703d0d'),
            ('DEC-0115', 1, 'apps/api/test/session.test.mjs',
             'f359ccc9409c639ea49251c77afc4c84bcefdf3be4831b70fc252bab21077586'),
        ):
            with self.subTest(path=path):
                history = [r for r in records if r['id'] == decision]
                self.assertEqual({r['boundary'] for r in history}, {path})
                record, = [r for r in history if r['revision'] == revision]
                previous = history[0]['new_sha256'] if revision == 2 else None
                self.assertEqual(record['old_sha256'], previous)
                self.assertEqual(record['new_sha256'], digest)
                for control in ('0100-identity-membership-sessions', '0120-api-and-bot'):
                    self.assertIn(f'docs/adr/{control}.md', record['controls'])
                self.assertIn('apps/api/test/session.test.mjs', record['test_evidence'])
                self.assertIn('tests/architecture-controls/test_session_records.py',
                              record['test_evidence'])
                target = ROOT / path
                current = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
                self.assertEqual(baseline.get(path), current)
