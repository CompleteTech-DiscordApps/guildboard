import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
BOUNDARY = 'apps/activity/src/reconnect.ts'
OLD_HASH = '26ba4ff6f45fd62d89e574bd3322bb3a0556d38f4dba5811335ef0f0c78b14dd'
NEW_HASH = '8ebf038a8e8e4f4000655edfa117a2dc6c206408c025a722117fa5b0c9354c84'


class ReconnectDecisionTests(unittest.TestCase):
    def test_reconnect_boundary_is_recorded_for_review(self):
        current_hash = hashlib.sha256((ROOT / BOUNDARY).read_bytes()).hexdigest()
        baseline = json.loads((ROOT / 'docs/architecture-controls/baseline.json').read_text())
        decisions = json.loads((ROOT / 'docs/architecture-controls/decisions.json').read_text())
        self.assertEqual(baseline['boundaries'][BOUNDARY], current_hash)
        matches = [record for record in decisions['records']
                   if record['boundary'] == BOUNDARY
                   and record['old_sha256'] == OLD_HASH
                   and record['new_sha256'] == NEW_HASH]
        self.assertEqual(len(matches), 1)
        self.assertIn('tests/engineering/verify-reconnect.test.mjs', matches[0]['test_evidence'])


if __name__ == '__main__':
    unittest.main()
