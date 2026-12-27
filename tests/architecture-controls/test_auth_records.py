import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'

TRANSITIONS = (
    (
        'DEC-0096',
        'packages/auth/README.md',
        '47fe83bc4d21274a0a7221d7e1baba3b59010abca489b6c68bb963135eb99f54',
        'b5b2e4209d1fd2588996d2a98602ed8a7ad19177bf6fb36bb1979fe0cdec24a9',
    ),
    (
        'DEC-0097',
        'packages/auth/package.json',
        '6231e40c27900f9c77ba9faaf1a9a351c15464bb506bd79cce77c8e87044f3c3',
        '6e0926e27174d1af6cfc5dd63cab9b094e28c1116a7cb99daac0dd94a36fcf50',
    ),
    (
        'DEC-0098',
        'packages/auth/src/index.ts',
        '9bc09c5598267291cd1ee9db2c66e83c50d173f82cd3ae08753478ad1f68e67d',
        '415b6654982693335a85108a78fa4adb728990165df7b5ec78d9166da16e123b',
    ),
    (
        'DEC-0099',
        'packages/auth/test/decision.test.ts',
        None,
        '678441cb0d06a3b48be8209579ea6e2860657398da0305416276b0e950b2644f',
    ),
    (
        'DEC-0100',
        'packages/auth/tsconfig.json',
        '3bff4e05652baeac4a983156e420117f182bafe79b4268ee028fd393fc90d46d',
        'cd3b18fa59ccf1954ed8b41e0298856b6ad3e1be0c4afc06485321d29c462a42',
    ),
)

MAIN_MODE_DECISIONS = (
    ('DEC-0088', 'packages/contracts/src/modes.ts'),
    ('DEC-0089', 'packages/contracts/test/modes.test.mjs'),
)

MAIN_CONFIG_DECISIONS = (
    ('DEC-0090', 'packages/config/README.md'),
    ('DEC-0091', 'packages/config/src/index.ts'),
    ('DEC-0092', 'packages/config/test/config.test.ts'),
    ('DEC-0093', 'packages/config/test/service-profiles.test.ts'),
)


MAIN_ELEMENT_DECISIONS = (
    ('DEC-0047', 'packages/contracts/src/element.ts'),
    ('DEC-0048', 'packages/contracts/src/index.ts'),
    ('DEC-0094', 'packages/contracts/src/version.ts'),
    ('DEC-0095', 'packages/contracts/test/element.test.mjs'),
)


class AuthDecisionRecordsTests(unittest.TestCase):
    def test_auth_boundary_changes_are_recorded_and_match_baseline(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision_id, path, old, new in TRANSITIONS:
            with self.subTest(path=path):
                current = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), current)
                matches = [
                    r
                    for r in records
                    if r['boundary'] == path
                    and r['old_sha256'] == old
                    and r['new_sha256'] == new
                ]
                self.assertEqual(len(matches), 1)
                self.assertEqual((matches[0]['id'], matches[0]['revision']), (decision_id, 1))
                self.assertIn('docs/adr/0110-roles-permissions-onboarding.md', matches[0]['controls'])
                self.assertIn('packages/auth/test/decision.test.ts', matches[0]['test_evidence'])

    def test_auth_decision_ids_are_exclusive_and_preserve_main_decisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))
        auth_ids = {r['id'] for r in records if r['boundary'].startswith('packages/auth/')}
        other_ids = {r['id'] for r in records if not r['boundary'].startswith('packages/auth/')}
        self.assertEqual(auth_ids & other_ids, set())
        for decision_id, path, _, _ in TRANSITIONS:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})
        for number in range(69, 88):
            identity = f'DEC-{number:04d}'
            boundaries = {r['boundary'] for r in records if r['id'] == identity}
            with self.subTest(identity=identity):
                self.assertEqual(len(boundaries), 1)
                self.assertTrue(next(iter(boundaries)).startswith('database/'))
        for decision_id, path in MAIN_MODE_DECISIONS + MAIN_CONFIG_DECISIONS + MAIN_ELEMENT_DECISIONS:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_grant_records_link_main_to_the_grant_changes(self):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        main = {path: new for _, path, _, new in TRANSITIONS}
        changes = (
            ('DEC-0096', 2, 'packages/auth/README.md',
             '8c397e121cf72f52cb2e8757991d3ea1b2a308c3339714da4620b649354933b2'),
            ('DEC-0098', 2, 'packages/auth/src/index.ts',
             'fdc5bb48d9dc7f58712ff35b1e8a6a124f9d07c7817b6b201aa9f2c799176baf'),
            ('DEC-0114', 1, 'packages/auth/src/grants.ts',
             'c01bd7f4f0d5c175ba4931b0b2c7a5bf2c4d6244f9f8a3dcddad0a9710b95c01'),
            ('DEC-0115', 1, 'packages/auth/test/grants.test.ts',
             '02b0c576aa152721450e0ced6a218e75631bebe401deb1ad5d627c87c439f47d'),
        )
        for decision_id, revision, path, new in changes:
            with self.subTest(path=path):
                self.assertEqual(baseline.get(path), hashlib.sha256((ROOT / path).read_bytes()).hexdigest())
                history = [r for r in records if r['id'] == decision_id]
                self.assertEqual({r['boundary'] for r in history}, {path})
                record, = [r for r in history if r['revision'] == revision]
                self.assertEqual(record['old_sha256'], main.get(path))
                self.assertEqual(record['new_sha256'], new)
                self.assertIn('docs/adr/0110-roles-permissions-onboarding.md', record['controls'])
                self.assertIn('docs/adr/0202-modes-and-presentation.md', record['controls'])
                self.assertIn('packages/auth/test/grants.test.ts', record['test_evidence'])
