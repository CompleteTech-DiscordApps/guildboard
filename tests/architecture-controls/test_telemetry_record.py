import json
from pathlib import Path
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'


class TelemetryDecisionTests(unittest.TestCase):
    def test_telemetry_preserves_database_decision(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        decisions = {(r['id'], r['revision']): r for r in records}
        self.assertEqual(len(decisions), len(records))
        for identity, boundary in [('DEC-0029', 'database/README.md'),
                                   ('DEC-0030', 'apps/api/src/telemetry.ts')]:
            record = decisions[identity, 1]
            self.assertEqual(record['boundary'], boundary)
            self.assertEqual(record['new_sha256'], baseline[boundary])
        telemetry = decisions['DEC-0030', 1]
        self.assertIsNone(telemetry['old_sha256'])
        self.assertIn('tests/engineering/t11-telemetry.test.mjs', telemetry['test_evidence'])
