import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'

# Preserve the canvas/collaboration wiring transitions even when later changes advance the baseline.
TRANSITIONS = (
    (
        'DEC-0051',
        'packages/canvas/package.json',
        'c169262161d2c2f9c99f2a268dbdb94d7ca7b34f585a47aa7194faa75b01a39c',
        'ddf6ae280cb8bc1d3f9682252659d0bfdd861e488e877514d7592e3e93978258',
        ('docs/adr/0201-canvas-schema-adapter-undo.md', 'docs/architecture.md'),
        (
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0052',
        'packages/canvas/src/adapter.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0201-canvas-schema-adapter-undo.md',),
        (
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0053',
        'packages/canvas/src/clipboard.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0201-canvas-schema-adapter-undo.md',),
        (
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0054',
        'packages/canvas/src/index.ts',
        '2b126be3af5b456be888c206f2c3e19f3eb23f86840f45fac7b14e8267c2af0e',
        '6b448202f545f338f2ede45e6545a4f8569aeead4e5944751914e4eb923f4528',
        (
            'docs/adr/0201-canvas-schema-adapter-undo.md',
            'docs/specifications/GB-T9-S1-security-privacy-contract.md',
        ),
        (
            'tests/engineering/t9-import-content.test.mjs',
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0055',
        'packages/canvas/src/serialize.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0201-canvas-schema-adapter-undo.md',),
        (
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0056',
        'packages/canvas/src/undo.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0201-canvas-schema-adapter-undo.md',),
        (
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0057',
        'packages/collaboration/package.json',
        '3ac2711e4f8785fe9f389083a1743d1d7e2badbcaf98aa11a575ba7fb6ec14a2',
        'c2de7d32b1f057c774bc080f9d6d477de60ad75da1b010595bdd0e7f2d48c16b',
        ('docs/adr/0200-realtime-protocol-and-contracts.md', 'docs/architecture.md'),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0058',
        'packages/collaboration/src/index.ts',
        '9bc09c5598267291cd1ee9db2c66e83c50d173f82cd3ae08753478ad1f68e67d',
        'a7307ba5769e6c9cdcad5dcbf2d5ff7cb86d05830ab86b64972cf6d327143f3a',
        (
            'docs/adr/0200-realtime-protocol-and-contracts.md',
            'docs/adr/0202-modes-and-presentation.md',
        ),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/build.test.mjs',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0059',
        'packages/collaboration/src/modes.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        (
            'docs/adr/0202-modes-and-presentation.md',
            'docs/adr/0200-realtime-protocol-and-contracts.md',
        ),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0060',
        'packages/collaboration/src/presence.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0200-realtime-protocol-and-contracts.md',),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0061',
        'packages/collaboration/src/presenter.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        (
            'docs/adr/0202-modes-and-presentation.md',
            'docs/adr/0200-realtime-protocol-and-contracts.md',
        ),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0062',
        'packages/collaboration/src/recovery.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0200-realtime-protocol-and-contracts.md',),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0063',
        'packages/collaboration/src/sequencer.ts',
        None,
        '879e0e92d7f679bc6fb60fdb9776284dd43c5302a95a7f8258947754a55206a6',
        ('docs/adr/0200-realtime-protocol-and-contracts.md',),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/boundaries.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0064',
        'packages/collaboration/test/wiring.test.ts',
        None,
        '242d4c90818e96ce292b4ea70dbf1678418f804025759939a3d6b05839f22a0c',
        ('docs/adr/0200-realtime-protocol-and-contracts.md',),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
    (
        'DEC-0065',
        'packages/collaboration/tsconfig.json',
        '3bff4e05652baeac4a983156e420117f182bafe79b4268ee028fd393fc90d46d',
        'cd3b18fa59ccf1954ed8b41e0298856b6ad3e1be0c4afc06485321d29c462a42',
        ('docs/adr/0200-realtime-protocol-and-contracts.md', 'docs/architecture.md'),
        (
            'packages/collaboration/test/wiring.test.ts',
            'tests/engineering/build.test.mjs',
            'tests/architecture-controls/test_canvas_collaboration_wiring_records.py',
        ),
    ),
)


class CanvasCollaborationWiringDecisionTests(unittest.TestCase):
    def assert_wiring_records(self, root, check_live_baseline=True):
        controls_dir = root / 'docs/architecture-controls'
        records = json.loads((controls_dir / 'decisions.json').read_text())['records']
        baseline = json.loads((controls_dir / 'baseline.json').read_text())['boundaries']

        identities = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(identities), len(set(identities)))

        for decision_id, path, old, new, expected_controls, expected_evidence in TRANSITIONS:
            label = f'{decision_id} ({path})'
            boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
            self.assertEqual(boundaries, {path}, label)

            matches = [
                r
                for r in records
                if r['boundary'] == path
                and r['old_sha256'] == old
                and r['new_sha256'] == new
            ]
            self.assertEqual(len(matches), 1, label)
            record = matches[0]
            self.assertEqual((record['id'], record['revision']), (decision_id, 1), label)
            self.assertTrue(record['rationale'].strip(), label)
            self.assertTrue(record['alternatives'], label)
            for control in expected_controls:
                self.assertIn(control, record['controls'], label)
            for evidence in expected_evidence:
                self.assertIn(evidence, record['test_evidence'], label)

            if check_live_baseline:
                target = root / path
                digest = (
                    hashlib.sha256(target.read_bytes()).hexdigest()
                    if target.exists()
                    else None
                )
                self.assertEqual(baseline.get(path), digest, label)

    def test_scene_serialization_decisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        history = {(r['id'], r['revision']): r for r in records}
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        suite = 'packages/canvas/test/serialize.test.mjs'
        for key, path, previous in (
            (('DEC-0055', 2), 'packages/canvas/src/serialize.ts', history['DEC-0055', 1]['new_sha256']),
            (('DEC-0119', 1), suite, None),
        ):
            with self.subTest(path=path):
                matches = [r for r in records if (r['id'], r['revision']) == key]
                self.assertEqual(len(matches), 1)
                record = matches[0]
                self.assertEqual({r['boundary'] for r in records if r['id'] == key[0]}, {path})
                self.assertEqual(record['boundary'], path)
                self.assertEqual(record['old_sha256'], previous)
                self.assertEqual(record['new_sha256'], baseline[path])
                self.assertEqual(baseline[path], hashlib.sha256((ROOT / path).read_bytes()).hexdigest())
                self.assertIn(suite, record['test_evidence'])
                self.assertIn('tests/engineering/build.test.mjs', record['test_evidence'])

    def test_wiring_boundaries_and_historical_records(self):
        self.assert_wiring_records(ROOT, check_live_baseline=True)

    def test_wiring_records_survive_future_boundary_evolution(self):
        decisions_src = json.loads((CONTROLS / 'decisions.json').read_text())
        baseline_src = json.loads((CONTROLS / 'baseline.json').read_text())
        next_num = max(int(r['id'].split('-')[1]) for r in decisions_src['records']) + 1

        with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
            tree = Path(tmp)
            controls = tree / 'docs/architecture-controls'
            controls.mkdir(parents=True)

            boundaries = dict(baseline_src['boundaries'])
            for _, path, _, _, _, _ in TRANSITIONS:
                src = ROOT / path
                if src.exists():
                    dst = tree / path
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    dst.write_bytes(src.read_bytes())

            # Simulate a later PR editing a placeholder (rev 2 on same ID), editing a manifest (new ID),
            # and removing a placeholder (new ID).
            adapter_bytes = b'export const adapterVersion = 1;\n'
            (tree / 'packages/canvas/src/adapter.ts').write_bytes(adapter_bytes)
            adapter_sha = hashlib.sha256(adapter_bytes).hexdigest()
            boundaries['packages/canvas/src/adapter.ts'] = adapter_sha

            pkg_bytes = b'{"name":"@guildboard/canvas","version":"0.0.1"}\n'
            (tree / 'packages/canvas/package.json').write_bytes(pkg_bytes)
            pkg_sha = hashlib.sha256(pkg_bytes).hexdigest()
            boundaries['packages/canvas/package.json'] = pkg_sha

            (tree / 'packages/collaboration/src/modes.ts').unlink()
            boundaries.pop('packages/collaboration/src/modes.ts', None)

            follow_up = [
                {
                    'id': 'DEC-0052',
                    'revision': 2,
                    'boundary': 'packages/canvas/src/adapter.ts',
                    'old_sha256': TRANSITIONS[1][3],
                    'new_sha256': adapter_sha,
                    'rationale': 'Implement initial canvas adapter.',
                    'alternatives': ['Keep placeholder empty.'],
                    'controls': ['docs/adr/0201-canvas-schema-adapter-undo.md'],
                    'test_evidence': ['tests/engineering/build.test.mjs'],
                },
                {
                    'id': f'DEC-{next_num:04d}',
                    'revision': 1,
                    'boundary': 'packages/canvas/package.json',
                    'old_sha256': TRANSITIONS[0][3],
                    'new_sha256': pkg_sha,
                    'rationale': 'Update canvas package manifest.',
                    'alternatives': ['Keep existing manifest.'],
                    'controls': ['docs/adr/0201-canvas-schema-adapter-undo.md'],
                    'test_evidence': ['tests/engineering/build.test.mjs'],
                },
                {
                    'id': f'DEC-{next_num + 1:04d}',
                    'revision': 1,
                    'boundary': 'packages/collaboration/src/modes.ts',
                    'old_sha256': TRANSITIONS[8][3],
                    'new_sha256': None,
                    'rationale': 'Remove obsolete placeholder.',
                    'alternatives': ['Keep empty module.'],
                    'controls': ['docs/adr/0202-modes-and-presentation.md'],
                    'test_evidence': ['packages/collaboration/test/wiring.test.ts'],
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
            self.assert_wiring_records(tree, check_live_baseline=True)

            # Reusing a wiring decision ID on another boundary must fail.
            reused = json.loads(json.dumps(evolved))
            reused['records'].append(
                dict(
                    follow_up[1],
                    id='DEC-0051',
                    revision=2,
                    boundary='packages/canvas/src/undo.ts',
                )
            )
            (controls / 'decisions.json').write_text(json.dumps(reused))
            with self.assertRaises(AssertionError):
                self.assert_wiring_records(tree, check_live_baseline=True)

            # Stale baseline hash must fail.
            (controls / 'decisions.json').write_text(json.dumps(evolved))
            stale = dict(boundaries)
            stale['packages/canvas/src/adapter.ts'] = '0' * 64
            (controls / 'baseline.json').write_text(
                json.dumps({'version': 1, 'boundaries': stale})
            )
            with self.assertRaises(AssertionError):
                self.assert_wiring_records(tree, check_live_baseline=True)


if __name__ == '__main__':
    unittest.main()
