import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'


class TelemetryDecisionTests(unittest.TestCase):
    def test_telemetry_preserves_database_decision(self):
        self.assert_history(CONTROLS)

    def test_later_decisions_can_change_both_baselines(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        originals = [r for r in records if r['id'] in ('DEC-0029', 'DEC-0030') and r['revision'] == 1]
        records = originals.copy()
        baseline = {}
        for index, original in enumerate(originals):
            digest = str(index) * 64
            baseline[original['boundary']] = digest
            records.append({**original, 'id': f'DEC-{31 + index:04d}',
                            'old_sha256': original['new_sha256'], 'new_sha256': digest})
        with TemporaryDirectory() as directory:
            controls = Path(directory)
            (controls / 'decisions.json').write_text(json.dumps({'records': records}))
            (controls / 'baseline.json').write_text(json.dumps({'boundaries': baseline}))
            self.assert_history(controls)

    def assert_history(self, controls):
        records = json.loads((controls / 'decisions.json').read_text())['records']
        decisions = {(r['id'], r['revision']): r for r in records}
        self.assertEqual(len(decisions), len(records))
        for identity, boundary in [('DEC-0029', 'database/README.md'),
                                   ('DEC-0030', 'apps/api/src/telemetry.ts')]:
            record = decisions[identity, 1]
            self.assertEqual(record['boundary'], boundary)
        telemetry = decisions['DEC-0030', 1]
        self.assertIsNone(telemetry['old_sha256'])
        self.assertIn('tests/engineering/t11-telemetry.test.mjs', telemetry['test_evidence'])
