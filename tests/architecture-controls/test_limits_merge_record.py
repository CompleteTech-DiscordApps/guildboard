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
        for identity, path, evidence, expects_new in [
            ('DEC-0030', 'apps/api/src/telemetry.ts', 'tests/engineering/t11-telemetry.test.mjs', True),
            ('DEC-0031', 'infra/godaddy/services/guildboard-api@.service', 'tests/verification/test_t10_service_units.py', True),
            ('DEC-0032', 'infra/godaddy/services/guildboard-backup@.service', 'tests/verification/test_t10_service_units.py', True),
            ('DEC-0033', 'infra/godaddy/services/guildboard-migrate@.service', 'tests/verification/test_t10_service_units.py', True),
            ('DEC-0034', 'infra/godaddy/services/README.md', 'tests/verification/test_t10_service_units.py', False),
            ('DEC-0035', 'infra/godaddy/release/README.md', 'tests/verification/test_t10_release.py', True),
            ('DEC-0036', 'infra/godaddy/release/release.py', 'tests/verification/test_t10_release.py', True),
            ('DEC-0037', 'infra/godaddy/nginx/README.md', 'tests/infra/test_nginx_empty_edge.py', False),
            ('DEC-0038', 'infra/godaddy/nginx/empty-edge.conf.template', 'tests/infra/test_nginx_empty_edge.py', True),
            ('DEC-0039', 'apps/bot/README.md', 'apps/bot/test/intake.test.mjs', False),
            ('DEC-0040', 'apps/bot/package.json', 'apps/bot/test/intake.test.mjs', False),
            ('DEC-0041', 'apps/bot/src/index.ts', 'apps/bot/test/intake.test.mjs', False),
            ('DEC-0042', 'apps/bot/test/intake.test.mjs', 'apps/bot/test/intake.test.mjs', True),
            ('DEC-0043', 'apps/api/src/limits-profile.ts', 'tests/engineering/t9-limits-profile.test.mjs', True),
            ('DEC-0044', 'apps/api/src/operation-rate-limit.ts', 'tests/engineering/t9-limits-profile.test.mjs', True),
        ]:
            with self.subTest(identity=identity, path=path):
                record = next(r for r in records if (r['id'], r['revision']) == (identity, 1))
                self.assertEqual(record['boundary'], path)
                if expects_new:
                    self.assertIsNone(record['old_sha256'])
                else:
                    self.assertIsNotNone(record['old_sha256'])
                self.assertIn(evidence, record['test_evidence'])
                target = ROOT / path
                digest = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
                self.assertEqual(baseline.get(path), digest)
                self.assertTrue(any(r['boundary'] == path and r['new_sha256'] == digest
                                    for r in records))


if __name__ == '__main__':
    unittest.main()
