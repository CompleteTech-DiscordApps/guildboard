import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class LimitsMergeRecordTests(unittest.TestCase):
    def test_merged_decisions_keep_unique_ids_and_boundary_evidence(self):
        controls = ROOT / 'docs/architecture-controls'
        records = json.loads((controls / 'decisions.json').read_text())['records']
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))
        for identity, path, evidence in [
            ('DEC-0030', 'apps/api/src/telemetry.ts', 'tests/engineering/t11-telemetry.test.mjs'),
            ('DEC-0031', 'apps/api/src/limits-profile.ts', 'tests/engineering/t9-limits-profile.test.mjs'),
            ('DEC-0032', 'apps/api/src/operation-rate-limit.ts', 'tests/engineering/t9-limits-profile.test.mjs'),
        ]:
            with self.subTest(path=path):
                record = next(r for r in records if (r['id'], r['revision']) == (identity, 1))
                self.assertEqual(record['boundary'], path)
                self.assertIsNone(record['old_sha256'])
                self.assertIn(evidence, record['test_evidence'])
                digest = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline[path], digest)
                self.assertTrue(any(r['boundary'] == path and r['new_sha256'] == digest
                                    for r in records))


if __name__ == '__main__':
    unittest.main()
