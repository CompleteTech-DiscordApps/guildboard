import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'

# Preserve the initial transitions even as later revisions advance the baseline.
TRANSITIONS = (
    ('DEC-0090', 'README.md',
     'de077535d8f5899a3bc084384d999f8c95c6f634935bccd5beef86431bb2caf8',
     '19fcd17bd1d866c397e23a2c826b74a87f950bb5f911e186408eda58aecd98bb'),
    ('DEC-0091', 'src/index.ts',
     '29a16bd7446b6157b9b3098c28a0314ee770db6ecf06b5a5df308cfde190a63c',
     'c9b3929d0f8e15842769127bc050135a17ad0b58c8c93e627547fd7f04f3a113'),
    ('DEC-0092', 'test/config.test.ts',
     '3aa52c34d8723bd05d49d107cd916c8ef985e91866f39a4705834626b16a8a5f',
     'd6532a012a4226207372240ae76e53fd76abbd4bc068cde9d1e8a18468207e1c'),
    ('DEC-0093', 'test/service-profiles.test.ts',
     None,
     'f543a99c84d8ce46e7d01f50b3cf05588ecf74145c74025fadff2a4114630781'),
)


class DiscordConfigRecordsTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which('gitleaks'), 'requires the security workflow scanner')
    def test_baseline_digests_pass_secret_scan(self):
        # A service name in a path can make its adjacent SHA-256 look like a token.
        subprocess.run(
            ['gitleaks', 'stdin', '--redact', '--no-banner', '--ignore-gitleaks-allow'],
            input=(CONTROLS / 'baseline.json').read_bytes(), check=True, timeout=30,
        )

    def test_discord_decision_ids_are_reserved_for_their_config_paths(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision_id, name, _, _ in TRANSITIONS:
            with self.subTest(decision_id=decision_id):
                paths = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(paths, {'packages/config/' + name})

    def test_mode_and_config_records_coexist(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        expected = {
            'DEC-0088': 'packages/contracts/src/modes.ts',
            'DEC-0089': 'packages/contracts/test/modes.test.mjs',
        }
        for decision_id, name, _, _ in TRANSITIONS:
            self.assertNotIn(decision_id, expected)
            expected[decision_id] = 'packages/config/' + name
        for decision_id, path in expected.items():
            with self.subTest(decision_id=decision_id):
                paths = [r['boundary'] for r in records
                         if r['id'] == decision_id and r['revision'] == 1]
                self.assertEqual(paths, [path])

    def test_initial_decision_ids_are_unique_across_packages(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        ids = [r['id'] for r in records if r['revision'] == 1]
        self.assertEqual(len(ids), len(set(ids)))

    def test_every_decision_id_maps_to_a_single_boundary(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        revisions = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(revisions), len(set(revisions)))
        by_id = {}
        for record in records:
            by_id.setdefault(record['id'], set()).add(record['boundary'])
        for decision_id, boundaries in by_id.items():
            with self.subTest(decision_id=decision_id):
                self.assertEqual(len(boundaries), 1)
        for number in range(69, 88):
            decision_id = f'DEC-{number:04d}'
            with self.subTest(decision_id=decision_id):
                self.assertEqual(len(by_id.get(decision_id, set())), 1)
                self.assertTrue(next(iter(by_id[decision_id])).startswith('database/'))

    def test_service_profile_transitions(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision_id, name, old, new in TRANSITIONS:
            path = 'packages/config/' + name
            with self.subTest(path=path):
                current = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), current)
                matches = [r for r in records if r['id'] == decision_id and r['revision'] == 1]
                self.assertEqual(len(matches), 1)
                record = matches[0]
                self.assertEqual(record['boundary'], path)
                self.assertEqual(record['old_sha256'], old)
                self.assertEqual(record['new_sha256'], new)
                self.assertIn('docs/adr/0120-api-and-bot.md', record['controls'])
                self.assertIn('planning/configuration-contract.md', record['controls'])
