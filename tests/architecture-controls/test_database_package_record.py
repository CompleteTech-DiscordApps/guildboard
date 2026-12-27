import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'

EXPECTED_DATABASE_DECISIONS = [
    ('DEC-0051', 'database/README.md'),
    ('DEC-0052', 'database/migrations/0002_storage_and_migration_journal.sql'),
    ('DEC-0053', 'database/package-lock.json'),
    ('DEC-0054', 'database/package.json'),
    ('DEC-0055', 'database/src/admission.ts'),
    ('DEC-0056', 'database/src/cli.ts'),
    ('DEC-0057', 'database/src/client.ts'),
    ('DEC-0058', 'database/src/counters.ts'),
    ('DEC-0059', 'database/src/errors.ts'),
    ('DEC-0060', 'database/src/index.ts'),
    ('DEC-0061', 'database/src/migrations.ts'),
    ('DEC-0062', 'database/src/runner.ts'),
    ('DEC-0063', 'database/src/transport.ts'),
    ('DEC-0064', 'database/test/admission.test.ts'),
    ('DEC-0065', 'database/test/counters-and-client.test.ts'),
    ('DEC-0066', 'database/test/engine/migration_engine.ts'),
    ('DEC-0067', 'database/test/migrations.test.ts'),
    ('DEC-0068', 'database/test/transport.test.ts'),
    ('DEC-0069', 'database/tsconfig.json'),
]


class DatabasePackageDecisionTests(unittest.TestCase):
    def test_database_package_preserves_telemetry_decision(self):
        self.assert_history(CONTROLS)

    def test_database_package_preserves_release_decisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for identity, filename in [('DEC-0035', 'README.md'), ('DEC-0036', 'release.py')]:
            with self.subTest(identity=identity):
                matches = [r for r in records if r['id'] == identity and r['revision'] == 1]
                self.assertEqual([r['boundary'] for r in matches], [f'infra/godaddy/release/{filename}'])
                self.assertIn('tests/verification/test_t10_release.py', matches[0]['test_evidence'])

    def test_database_decisions_leave_nginx_ids_to_the_empty_edge(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for identity, filename in [('DEC-0037', 'README.md'), ('DEC-0038', 'empty-edge.conf.template')]:
            with self.subTest(identity=identity):
                boundaries = {r['boundary'] for r in records if r['id'] == identity}
                self.assertEqual(boundaries, {f'infra/godaddy/nginx/{filename}'})

    def test_database_revisions_leave_bot_intake_ids_to_the_bot(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        files = ('README.md', 'package.json', 'src/index.ts', 'test/intake.test.mjs')
        for number, filename in enumerate(files, start=39):
            identity = f'DEC-{number:04d}'
            with self.subTest(identity=identity):
                boundaries = {r['boundary'] for r in records if r['id'] == identity}
                self.assertEqual(boundaries, {f'apps/bot/{filename}'})

    def test_database_revisions_leave_limits_ids_to_the_api(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for identity, filename in [('DEC-0043', 'limits-profile.ts'), ('DEC-0044', 'operation-rate-limit.ts')]:
            with self.subTest(identity=identity):
                boundaries = {r['boundary'] for r in records if r['id'] == identity}
                self.assertEqual(boundaries, {f'apps/api/src/{filename}'})

    def test_database_revisions_keep_their_original_boundary_and_base_digest(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        decisions = {(r['id'], r['revision']): r for r in records}
        for identity, boundary in EXPECTED_DATABASE_DECISIONS:
            revisions = sorted(r['revision'] for r in records if r['id'] == identity)
            minimum = {
                'DEC-0051': 2, 'DEC-0052': 2, 'DEC-0055': 4, 'DEC-0056': 3,
                'DEC-0061': 2, 'DEC-0062': 3, 'DEC-0064': 4, 'DEC-0066': 2, 'DEC-0067': 4,
            }.get(identity, 1)
            self.assertGreaterEqual(len(revisions), minimum, boundary)
            self.assertEqual(revisions, list(range(1, len(revisions) + 1)), boundary)
            for revision in revisions[1:]:
                with self.subTest(identity=identity, revision=revision):
                    original = decisions[identity, 1]
                    revised = decisions[identity, revision]
                    self.assertEqual(revised['boundary'], original['boundary'])
                    self.assertEqual(revised['old_sha256'], original['old_sha256'])

    def test_later_decisions_can_update_database_and_telemetry_baselines(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        updated = list(records)
        baseline = {}
        next_id = 1 + max(int(r['id'][4:]) for r in records)
        for index, identity in enumerate(('DEC-0030', 'DEC-0051')):
            original = max((r for r in records if r['id'] == identity), key=lambda r: r['revision'])
            digest = str(index) * 64
            baseline[original['boundary']] = digest
            updated.append({
                **original,
                'id': f'DEC-{next_id + index:04d}',
                'revision': 1,
                'old_sha256': original['new_sha256'],
                'new_sha256': digest,
            })
        with TemporaryDirectory() as directory:
            controls = Path(directory)
            (controls / 'decisions.json').write_text(json.dumps({'version': 1, 'records': updated}))
            (controls / 'baseline.json').write_text(json.dumps({'version': 1, 'boundaries': baseline}))
            self.assert_history(controls)

    def assert_history(self, controls):
        records = json.loads((controls / 'decisions.json').read_text())['records']
        decisions = {(r['id'], r['revision']): r for r in records}
        self.assertEqual(len(decisions), len(records))

        dec_0029 = decisions['DEC-0029', 1]
        self.assertEqual(dec_0029['boundary'], 'database/README.md')

        telemetry = decisions['DEC-0030', 1]
        self.assertEqual(telemetry['boundary'], 'apps/api/src/telemetry.ts')
        self.assertIsNone(telemetry['old_sha256'])
        self.assertIn('tests/engineering/t11-telemetry.test.mjs', telemetry['test_evidence'])

        for identity, boundary in EXPECTED_DATABASE_DECISIONS:
            record = decisions[identity, 1]
            self.assertEqual(record['boundary'], boundary)
            if identity == 'DEC-0051':
                self.assertEqual(record['old_sha256'], dec_0029['new_sha256'])
                self.assertNotEqual(record['new_sha256'], record['old_sha256'])
            else:
                self.assertIsNone(record['old_sha256'])
            self.assertIn('docs/adr/0300-database-storage-and-recovery.md', record['controls'])
            self.assertIn('tests/verification/test_database_engines_ci.py', record['test_evidence'])


if __name__ == '__main__':
    unittest.main()
