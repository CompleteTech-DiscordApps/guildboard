import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
PRIOR_RECORDS = (
    ('DEC-0030', 1, 'apps/api/src/telemetry.ts'),
    ('DEC-0031', 1, 'infra/godaddy/services/guildboard-api@.service'),
    ('DEC-0032', 1, 'infra/godaddy/services/guildboard-backup@.service'),
    ('DEC-0033', 1, 'infra/godaddy/services/guildboard-migrate@.service'),
    ('DEC-0034', 1, 'infra/godaddy/services/README.md'),
    ('DEC-0035', 1, 'infra/godaddy/release/README.md'),
    ('DEC-0036', 1, 'infra/godaddy/release/release.py'),
)
HISTORICAL_RECORDS = (
    (
        'DEC-0037',
        1,
        'infra/godaddy/nginx/README.md',
        '1dcedadea8c5529bcc5dcd327e800494dd0ebf66b6a96bc3b3dc746eb4c52309',
        '81cbb563d50daccbad301540b90ff3f566759142720e6fd7f58a93bfef253af7',
    ),
    (
        'DEC-0038',
        1,
        'infra/godaddy/nginx/empty-edge.conf.template',
        None,
        'd212d0f3716ad53028aada3df9c5fc84a7c99c4a3707caf2b839218ebc843f6a',
    ),
)


class NginxDecisionTests(unittest.TestCase):
    def assert_historical_decisions(self, root):
        records = json.loads((root / 'docs/architecture-controls/decisions.json').read_text())['records']
        identities = [(record['id'], record['revision']) for record in records]
        self.assertEqual(len(identities), len(set(identities)))
        decisions = dict(zip(identities, records))
        for prior_id, prior_rev, prior_boundary in PRIOR_RECORDS:
            self.assertIn((prior_id, prior_rev), decisions)
            self.assertEqual(decisions[prior_id, prior_rev]['boundary'], prior_boundary)
        for decision_id, revision, boundary, old_sha256, new_sha256 in HISTORICAL_RECORDS:
            self.assertIn((decision_id, revision), decisions)
            record = decisions[decision_id, revision]
            self.assertEqual(record['boundary'], boundary)
            self.assertEqual(record['old_sha256'], old_sha256)
            self.assertEqual(record['new_sha256'], new_sha256)
            self.assertIn('docs/adr/0402-deployment.md', record['controls'])
            self.assertIn('tests/infra/test_nginx_empty_edge.py', record['test_evidence'])

    def test_empty_edge_decisions_are_recorded_as_immutable_history(self):
        self.assert_historical_decisions(ROOT)

    def test_empty_edge_decisions_survive_future_boundary_evolution(self):
        decisions_src = json.loads((ROOT / 'docs/architecture-controls/decisions.json').read_text())
        next_num = max(int(record['id'].split('-')[1]) for record in decisions_src['records']) + 1
        for action in ('edit_both', 'remove_template'):
            with self.subTest(action=action):
                with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
                    tree = Path(tmp)
                    controls = tree / 'docs/architecture-controls'
                    nginx_dir = tree / 'infra/godaddy/nginx'
                    controls.mkdir(parents=True)
                    nginx_dir.mkdir(parents=True)

                    new_readme = b'# Updated Nginx deployment contract\n'
                    (nginx_dir / 'README.md').write_bytes(new_readme)
                    new_readme_sha = hashlib.sha256(new_readme).hexdigest()
                    boundaries = {'infra/godaddy/nginx/README.md': new_readme_sha}

                    if action == 'edit_both':
                        new_template = b'# Updated local fixture\n'
                        (nginx_dir / 'empty-edge.conf.template').write_bytes(new_template)
                        new_template_sha = hashlib.sha256(new_template).hexdigest()
                        boundaries['infra/godaddy/nginx/empty-edge.conf.template'] = new_template_sha
                    else:
                        new_template_sha = None

                    follow_up = [
                        {
                            'id': f'DEC-{next_num:04d}',
                            'revision': 1,
                            'boundary': 'infra/godaddy/nginx/README.md',
                            'old_sha256': HISTORICAL_RECORDS[0][4],
                            'new_sha256': new_readme_sha,
                            'rationale': 'Follow-up update to Nginx documentation.',
                            'alternatives': ['Keep temporary fixture documentation.'],
                            'controls': ['docs/adr/0402-deployment.md'],
                            'test_evidence': ['tests/infra/test_nginx_empty_edge.py'],
                        },
                        {
                            'id': f'DEC-{next_num + 1:04d}',
                            'revision': 1,
                            'boundary': 'infra/godaddy/nginx/empty-edge.conf.template',
                            'old_sha256': HISTORICAL_RECORDS[1][4],
                            'new_sha256': new_template_sha,
                            'rationale': 'Follow-up evolution of temporary Nginx fixture.',
                            'alternatives': ['Keep initial local fixture unchanged.'],
                            'controls': ['docs/adr/0402-deployment.md'],
                            'test_evidence': ['tests/infra/test_nginx_empty_edge.py'],
                        },
                    ]
                    (controls / 'baseline.json').write_text(
                        json.dumps({'version': 1, 'boundaries': boundaries})
                    )
                    evolved = {
                        'version': decisions_src['version'],
                        'records': decisions_src['records'] + follow_up,
                    }
                    (controls / 'decisions.json').write_text(json.dumps(evolved))
                    self.assert_historical_decisions(tree)

                    prior_ids = {record[0] for record in PRIOR_RECORDS}
                    for tampered_id in (
                        *(record[0] for record in PRIOR_RECORDS),
                        *(record[0] for record in HISTORICAL_RECORDS),
                    ):
                        tampered = json.loads(json.dumps(evolved))
                        for rec in tampered['records']:
                            if rec['id'] == tampered_id and rec['revision'] == 1:
                                if tampered_id in prior_ids:
                                    rec['boundary'] = 'infra/godaddy/nginx/README.md'
                                else:
                                    rec['new_sha256'] = '0' * 64
                        (controls / 'decisions.json').write_text(json.dumps(tampered))
                        with self.assertRaises(AssertionError):
                            self.assert_historical_decisions(tree)


if __name__ == '__main__':
    unittest.main()
