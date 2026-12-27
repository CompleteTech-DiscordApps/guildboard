import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONTROLS = ROOT / 'docs/architecture-controls'
# Preserve the initial v1 transitions even when later changes advance the baseline.
TRANSITIONS = (
    (
        'DEC-0045',
        'packages/contracts/README.md',
        'ef7d521bc7d7789c60824b1caecf0a63a20b28db0237493f15ab3e4a4b8af1c8',
        '92993d4801ec3a090a73a255c2d435135e846c2385093e5c93753b09bba09dc4',
    ),
    (
        'DEC-0046',
        'packages/contracts/package.json',
        'd71f6d03b66ca82470aa423562fa05c9d9ccff0287a206e7632f8ec87b3eb2da',
        '52805826fd9d56e926ae0bcb2330ef7b47924984a24c33b8fe88f4d4430c571a',
    ),
    (
        'DEC-0047',
        'packages/contracts/src/element.ts',
        None,
        '8e609bb71c20b858c77f0e9f90bb1319db8477b13f9f965f1a1e18524bf50881',
    ),
    (
        'DEC-0048',
        'packages/contracts/src/index.ts',
        '4dfcc050c092af72f214f083b59f40c4e540c802d7a1598a86e82511a6d8c192',
        'e2878cb2b12b2a1544bd3d6a60f5a4b9fdbfe3a8991e8e15db03d7523f98d891',
    ),
    (
        'DEC-0049',
        'packages/contracts/src/modes.ts',
        None,
        '8e609bb71c20b858c77f0e9f90bb1319db8477b13f9f965f1a1e18524bf50881',
    ),
    (
        'DEC-0050',
        'packages/contracts/test/core.test.mjs',
        None,
        'fbd1007bf2cdfdc199a8cbec7236af947aaec58e441043ec7764bf3a8693db5d',
    ),
)


EPHEMERAL_TRANSITIONS = (
    (
        'DEC-0066',
        'packages/contracts/README.md',
        '92993d4801ec3a090a73a255c2d435135e846c2385093e5c93753b09bba09dc4',
        '11417dcc3b47c2fcd4312db2b41f09629db0ce84f78b7ff3eff9ffbc9b8018f7',
    ),
    (
        'DEC-0067',
        'packages/contracts/src/index.ts',
        'e2878cb2b12b2a1544bd3d6a60f5a4b9fdbfe3a8991e8e15db03d7523f98d891',
        'b906c92ddcaee5df994ddda57a79aa7db55ec9c4aa9186a5776c919c22301cf1',
    ),
    (
        'DEC-0068',
        'packages/contracts/test/ephemeral.test.mjs',
        None,
        'd97460a125ac6ab7218eb02666d9dc39e1a628188dc1396fcdac5979a3434113',
    ),
)


class ContractsDecisionTests(unittest.TestCase):
    def test_limits_and_contract_ids_are_reserved_for_their_boundaries(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        expected = [
            ('DEC-0043', 'apps/api/src/limits-profile.ts'),
            ('DEC-0044', 'apps/api/src/operation-rate-limit.ts'),
            *((decision_id, path) for decision_id, path, _, _ in TRANSITIONS + EPHEMERAL_TRANSITIONS),
        ]
        for decision_id, path in expected:
            with self.subTest(decision_id=decision_id):
                boundaries = {r['boundary'] for r in records if r['id'] == decision_id}
                self.assertEqual(boundaries, {path})

    def test_initial_v1_boundaries(self):
        self.check_transitions(TRANSITIONS, 'packages/contracts/test/core.test.mjs')

    def test_viewport_and_presence_boundaries(self):
        self.check_transitions(EPHEMERAL_TRANSITIONS, 'packages/contracts/test/ephemeral.test.mjs')

    def check_transitions(self, transitions, evidence):
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision_id, path, old, new in transitions:
            with self.subTest(path=path):
                current = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline.get(path), current)
                matches = [r for r in records if r['boundary'] == path
                           and r['old_sha256'] == old and r['new_sha256'] == new]
                self.assertEqual(len(matches), 1)
                self.assertEqual((matches[0]['id'], matches[0]['revision']), (decision_id, 1))
                self.assertIn('docs/adr/0200-realtime-protocol-and-contracts.md',
                              matches[0]['controls'])
                self.assertIn(evidence, matches[0]['test_evidence'])
