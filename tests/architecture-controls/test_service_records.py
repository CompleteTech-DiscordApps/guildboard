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
SERVICE_RECORDS = (
    (
        'DEC-0034',
        1,
        'infra/godaddy/services/README.md',
        '485b9ab42d86baf0072cbaf5424f8bf686f9174e32389c637322f1a90b74d098',
        '9e3251638fa6ffd7f009c6c80b592ff2aa8c0dc164a4652c072aee2c3900fe4f',
    ),
    (
        'DEC-0031',
        1,
        'infra/godaddy/services/guildboard-api@.service',
        None,
        '6a6061325ef04996730abca78b02df8c85557beb39542ae3fc8680c728c8c21b',
    ),
    (
        'DEC-0032',
        1,
        'infra/godaddy/services/guildboard-backup@.service',
        None,
        '33b3808ec5ff28e07aba1740cea165d682ded3b278081e6e7a6812909e2529ec',
    ),
    (
        'DEC-0033',
        1,
        'infra/godaddy/services/guildboard-migrate@.service',
        None,
        'c99c8b496fb9cdee933e12294d84906ef90d13ff6478033b727f6530848db2d6',
    ),
)


class ServiceRecordTests(unittest.TestCase):
    def test_service_decisions_keep_telemetry_history(self):
        controls = ROOT / 'docs/architecture-controls'
        records = json.loads((controls / 'decisions.json').read_text())['records']
        paths = [r['boundary'] for r in records if (r['id'], r['revision']) == ('DEC-0030', 1)]
        telemetry = 'apps/api/src/telemetry.ts'
        self.assertEqual(paths, [telemetry])
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        target = ROOT / telemetry
        expected = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
        self.assertEqual(baseline.get(telemetry), expected)

    def test_service_records_preserve_historical_decisions_and_baseline(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        identities = [(record['id'], record['revision']) for record in records]
        self.assertEqual(len(identities), len(set(identities)))
        decisions = dict(zip(identities, records))
        for decision_id, revision, path, old_sha256, new_sha256 in SERVICE_RECORDS:
            with self.subTest(decision=decision_id, path=path):
                record = decisions[decision_id, revision]
                self.assertEqual(record['boundary'], path)
                self.assertEqual(record['old_sha256'], old_sha256)
                self.assertEqual(record['new_sha256'], new_sha256)
                self.assertIn('docs/adr/0402-deployment.md', record['controls'])
                self.assertIn('tests/verification/test_t10_service_units.py', record['test_evidence'])
                target = ROOT / path
                expected_digest = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
                self.assertEqual(baseline.get(path), expected_digest)

    def test_service_records_survive_follow_up_updates(self):
        for _, _, path, _, _ in SERVICE_RECORDS:
            for action in ('edit', 'delete'):
                with self.subTest(path=path, action=action):
                    with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
                        tmp_root = Path(tmp)
                        controls_src = ROOT / 'docs/architecture-controls'
                        controls_dst = tmp_root / 'docs/architecture-controls'
                        controls_dst.mkdir(parents=True)
                        for name in ('baseline.json', 'decisions.json'):
                            shutil.copy2(controls_src / name, controls_dst / name)
                        services_src = ROOT / 'infra/godaddy/services'
                        services_dst = tmp_root / 'infra/godaddy/services'
                        if services_src.exists():
                            shutil.copytree(services_src, services_dst)
                        else:
                            services_dst.mkdir(parents=True)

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
                            'rationale': 'Follow-up update to provisional service boundary.',
                            'alternatives': ['Keep earlier provisional artifact.'],
                            'controls': ['docs/adr/0402-deployment.md'],
                            'test_evidence': ['tests/verification/test_t10_service_units.py'],
                        })
                        (controls_dst / 'decisions.json').write_text(json.dumps(decisions_data))

                        with mock.patch.object(sys.modules[__name__], 'ROOT', tmp_root):
                            self.test_service_records_preserve_historical_decisions_and_baseline()


if __name__ == '__main__':
    unittest.main()
