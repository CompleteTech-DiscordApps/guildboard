import json
from pathlib import Path
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'


class DatabaseEnginesDecisionTests(unittest.TestCase):
    def test_database_workflow_preserves_reconnect_and_parser_decisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        identities = [(record['id'], record['revision']) for record in records]
        self.assertEqual(len(identities), len(set(identities)))
        decisions = dict(zip(identities, records))
        self.assertEqual(decisions['DEC-0027', 1]['boundary'], 'apps/activity/src/reconnect.ts')
        self.assertEqual(decisions['DEC-0028', 1]['boundary'],
                         'packages/config/test/verify-parsers.test.ts')
        database = decisions['DEC-0029', 1]
        self.assertEqual(database['boundary'], 'database/README.md')
        self.assertEqual(database['old_sha256'],
                         'd5c508d75ecd576024f59451ad25f79bccdb0d1eccd76397da885f750af08a98')
        self.assertEqual(database['new_sha256'],
                         'c2212ae94eb75ac3745f76da6f88fe388248895dbf584e8872b7bed236d4cd46')
        self.assertIn('tests/verification/test_database_engines_ci.py', database['test_evidence'])
