import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
# Preserve the initial API foundation transitions even when later changes advance the baseline.
TRANSITIONS = (
    (
        'DEC-0101',
        'apps/api/FASTIFY-LICENSE.txt',
        None,
        '23c91863859171455a536380991b4160fee4e19e2d8dc353ecf7143cc4e53ca2',
        ('docs/adr/0120-api-and-bot.md', 'docs/license-supply-chain-policy.md'),
    ),
    (
        'DEC-0102',
        'apps/api/README.md',
        'cf9cc97a56565e2bf39b01d69b13f85bb6610a248d61400527724df26eef1769',
        '48310e258af114591d899c5da802e31df9b9ef4edc5be5d637ecc0c9fd4e6acd',
        ('docs/adr/0120-api-and-bot.md',),
    ),
    (
        'DEC-0103',
        'apps/api/package.json',
        'eaac38a764a8df617c19d355d35ac3c73cd0c2d529beaea0774e8f01cf6e8029',
        '86c4ede59ab0236625b7c531e1e10fb136b9ba8520030e92379a7f1c515a89eb',
        ('docs/adr/0120-api-and-bot.md',),
    ),
    (
        'DEC-0104',
        'apps/api/src/app.ts',
        None,
        '9a2aff38d39669b4f5a3d29500697e8e565dd16733c59dea88e28e16631c7169',
        ('docs/adr/0120-api-and-bot.md',),
    ),
    (
        'DEC-0105',
        'apps/api/test/app.test.mjs',
        None,
        'cfcf827c2a1fe147bb196543ecd86d92e1dc544c4d94cef7a381c75172c35e7d',
        ('docs/adr/0120-api-and-bot.md',),
    ),
)


class ApiFoundationRecordsTests(unittest.TestCase):
    def test_api_foundation_ids_are_reserved_and_unique(self):
        controls = ROOT / 'docs/architecture-controls'
        for name in ('baseline.json', 'decisions.json'):
            raw_file = (controls / name).read_text()
            for marker in ('<<<<<<<', '=======', '>>>>>>>'):
                self.assertNotIn(marker, raw_file)
        records = json.loads((controls / 'decisions.json').read_text())['records']
        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))
        for index in range(51, 101):
            earlier_id = f'DEC-{index:04d}'
            with self.subTest(earlier_id=earlier_id):
                boundaries = {r['boundary'] for r in records if r['id'] == earlier_id}
                self.assertTrue(boundaries)
                for boundary in boundaries:
                    self.assertFalse(boundary.startswith('apps/api/'))
        for decision_id, path, _, _, _ in TRANSITIONS:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_auth_decisions_remain_reserved_after_api_merge(self):
        records = json.loads((ROOT / 'docs/architecture-controls/decisions.json').read_text())['records']
        for index in range(96, 101):
            decision_id = f'DEC-{index:04d}'
            with self.subTest(decision_id=decision_id):
                paths = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(len(paths), 1)
                self.assertTrue(next(iter(paths)).startswith('packages/auth/'))

    def test_api_foundation_boundaries_and_records(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        for decision_id, path, old, new, expected_controls in TRANSITIONS:
            with self.subTest(path=path):
                target = ROOT / path
                current = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
                self.assertEqual(baseline.get(path), current)
                matches = [
                    r for r in records
                    if r['boundary'] == path and r['old_sha256'] == old and r['new_sha256'] == new
                ]
                self.assertEqual(len(matches), 1)
                self.assertEqual((matches[0]['id'], matches[0]['revision']), (decision_id, 1))
                for control in expected_controls:
                    self.assertIn(control, matches[0]['controls'])
                self.assertIn('apps/api/test/app.test.mjs', matches[0]['test_evidence'])
                self.assertIn(
                    'tests/architecture-controls/test_api_foundation_records.py',
                    matches[0]['test_evidence'],
                )

    def test_api_foundation_records_survive_follow_up_updates(self):
        for _, path, _, _, expected_controls in TRANSITIONS:
            for action in ('edit', 'delete'):
                with self.subTest(path=path, action=action):
                    with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
                        tmp_root = Path(tmp)
                        controls_src = ROOT / 'docs/architecture-controls'
                        controls_dst = tmp_root / 'docs/architecture-controls'
                        controls_dst.mkdir(parents=True)
                        for name in ('baseline.json', 'decisions.json'):
                            shutil.copy2(controls_src / name, controls_dst / name)
                        shutil.copytree(ROOT / 'apps/api', tmp_root / 'apps/api')

                        baseline_data = json.loads((controls_dst / 'baseline.json').read_text())
                        decisions_data = json.loads((controls_dst / 'decisions.json').read_text())
                        previous_digest = baseline_data['boundaries'].get(path)
                        target = tmp_root / path
                        if action == 'edit':
                            updated_bytes = b'follow-up update for ' + path.encode() + b'\n'
                            target.parent.mkdir(parents=True, exist_ok=True)
                            target.write_bytes(updated_bytes)
                            updated_digest = hashlib.sha256(updated_bytes).hexdigest()
                            baseline_data['boundaries'][path] = updated_digest
                        else:
                            target.unlink(missing_ok=True)
                            updated_digest = None
                            baseline_data['boundaries'].pop(path, None)
                        (controls_dst / 'baseline.json').write_text(json.dumps(baseline_data))

                        max_num = max(int(r['id'].split('-', 1)[1]) for r in decisions_data['records'])
                        decisions_data['records'].append({
                            'id': f'DEC-{max_num + 1:04d}',
                            'revision': 1,
                            'boundary': path,
                            'old_sha256': previous_digest,
                            'new_sha256': updated_digest,
                            'rationale': 'Follow-up update to API foundation boundary.',
                            'alternatives': ['Keep earlier API foundation artifact.'],
                            'controls': list(expected_controls),
                            'test_evidence': ['apps/api/test/app.test.mjs'],
                        })
                        (controls_dst / 'decisions.json').write_text(json.dumps(decisions_data))

                        with mock.patch.object(sys.modules[__name__], 'ROOT', tmp_root):
                            self.test_api_foundation_ids_are_reserved_and_unique()
                            self.test_api_foundation_boundaries_and_records()


if __name__ == '__main__':
    unittest.main()
