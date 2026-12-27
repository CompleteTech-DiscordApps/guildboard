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
             'bd51db1c2c3e39a30a10c217d971d514a70a3b9f259cd1aaff2d80d2e0a0605d'),
            ('DEC-0115', 1, 'apps/api/test/session.test.mjs',
             '277a46609006001863f371d5c98bed4b938bf701a8da7cf0b002f98f91d1551b'),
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
