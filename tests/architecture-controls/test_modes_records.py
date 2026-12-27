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
INITIAL_MODES_SHA = '8e609bb71c20b858c77f0e9f90bb1319db8477b13f9f965f1a1e18524bf50881'
MODE_TRANSITIONS = (
    (
        'DEC-0088',
        'packages/contracts/src/modes.ts',
        INITIAL_MODES_SHA,
        'de1aa891831b5444ae7dd5f7eae91bc4cfd78b60a0b41e4ab54230a69ba8b31b',
    ),
    (
        'DEC-0089',
        'packages/contracts/test/modes.test.mjs',
        None,
        'c2bdb9cf64d17f3f3e6f3a5cce7b02eb0f735aaadd040cae1b0e0db2a9e8dd22',
    ),
)


class ModesDecisionTests(unittest.TestCase):
    def test_mode_contract_decisions_preserve_history_and_ids(self):
        controls = ROOT / 'docs/architecture-controls'
        records = json.loads((controls / 'decisions.json').read_text())['records']
        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))
        decisions = dict(zip(identities, records))

        initial = decisions.get(('DEC-0049', 1))
        self.assertIsNotNone(initial)
        self.assertEqual(initial['boundary'], 'packages/contracts/src/modes.ts')
        self.assertIsNone(initial['old_sha256'])
        self.assertEqual(initial['new_sha256'], INITIAL_MODES_SHA)

        reserved = [
            ('DEC-0049', 'packages/contracts/src/modes.ts'),
            ('DEC-0051', 'packages/canvas/package.json'),
            ('DEC-0052', 'packages/canvas/src/adapter.ts'),
            ('DEC-0066', 'packages/contracts/README.md'),
            ('DEC-0067', 'packages/contracts/src/index.ts'),
            ('DEC-0068', 'packages/contracts/test/ephemeral.test.mjs'),
            ('DEC-0069', 'database/README.md'),
            ('DEC-0070', 'database/migrations/0002_storage_and_migration_journal.sql'),
            ('DEC-0087', 'database/tsconfig.json'),
            *((decision_id, path) for decision_id, path, _, _ in MODE_TRANSITIONS),
        ]
        for decision_id, path in reserved:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_mode_contract_boundaries_and_decisions(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        for decision_id, path, old, new in MODE_TRANSITIONS:
            with self.subTest(path=path):
                target = ROOT / path
                current = hashlib.sha256(target.read_bytes()).hexdigest() if target.exists() else None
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
                self.assertIn('docs/adr/0202-modes-and-presentation.md', matches[0]['controls'])
                self.assertIn('packages/contracts/test/modes.test.mjs', matches[0]['test_evidence'])

    def test_mode_contract_records_survive_follow_up_updates(self):
        for _, path, _, _ in MODE_TRANSITIONS:
            for action in ('edit', 'delete'):
                with self.subTest(path=path, action=action):
                    with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
                        tmp_root = Path(tmp)
                        controls_src = ROOT / 'docs/architecture-controls'
                        controls_dst = tmp_root / 'docs/architecture-controls'
                        controls_dst.mkdir(parents=True)
                        for name in ('baseline.json', 'decisions.json'):
                            shutil.copy2(controls_src / name, controls_dst / name)
                        contracts_dst = tmp_root / 'packages/contracts'
                        shutil.copytree(
                            ROOT / 'packages/contracts',
                            contracts_dst,
                            ignore=shutil.ignore_patterns('dist', 'node_modules'),
                        )

                        baseline_data = json.loads((controls_dst / 'baseline.json').read_text())
                        decisions_data = json.loads((controls_dst / 'decisions.json').read_text())
                        previous_digest = baseline_data['boundaries'].get(path)
                        target = tmp_root / path
                        if action == 'edit':
                            updated_bytes = b'// follow-up update for ' + path.encode() + b'\n'
                            target.write_bytes(updated_bytes)
                            updated_digest = hashlib.sha256(updated_bytes).hexdigest()
                            baseline_data['boundaries'][path] = updated_digest
                        else:
                            target.unlink(missing_ok=True)
                            updated_digest = None
                            baseline_data['boundaries'].pop(path, None)
                        (controls_dst / 'baseline.json').write_text(json.dumps(baseline_data))

                        max_num = max(int(r['id'].split('-', 1)[1]) for r in decisions_data['records'])
                        decisions_data['records'].append(
                            {
                                'id': f'DEC-{max_num + 1:04d}',
                                'revision': 1,
                                'boundary': path,
                                'old_sha256': previous_digest,
                                'new_sha256': updated_digest,
                                'rationale': 'Follow-up update to mode contract boundary.',
                                'alternatives': ['Keep previous mode contract boundary.'],
                                'controls': ['docs/adr/0202-modes-and-presentation.md'],
                                'test_evidence': ['packages/contracts/test/modes.test.mjs'],
                            }
                        )
                        (controls_dst / 'decisions.json').write_text(json.dumps(decisions_data))

                        with mock.patch.object(sys.modules[__name__], 'ROOT', tmp_root):
                            self.test_mode_contract_decisions_preserve_history_and_ids()
                            self.test_mode_contract_boundaries_and_decisions()


if __name__ == '__main__':
    unittest.main()
