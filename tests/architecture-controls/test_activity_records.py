import json
from pathlib import Path
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'


class ActivityDecisionTests(unittest.TestCase):
    def test_scaffold_decisions_follow_existing_boundaries(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        expected = [
            'database/README.md',
            'apps/api/src/telemetry.ts',
            'infra/godaddy/services/guildboard-api@.service',
            'infra/godaddy/services/guildboard-backup@.service',
            'infra/godaddy/services/guildboard-migrate@.service',
            'infra/godaddy/services/README.md',
            'infra/godaddy/release/README.md',
            'infra/godaddy/release/release.py',
            'infra/godaddy/nginx/README.md',
            'infra/godaddy/nginx/empty-edge.conf.template',
            'apps/bot/README.md',
            'apps/bot/package.json',
            'apps/bot/src/index.ts',
            'apps/bot/test/intake.test.mjs',
            'apps/api/src/limits-profile.ts',
            'apps/api/src/operation-rate-limit.ts',
            'packages/contracts/README.md',
            'packages/contracts/package.json',
            'packages/contracts/src/element.ts',
            'packages/contracts/src/index.ts',
            'packages/contracts/src/modes.ts',
            'packages/contracts/test/core.test.mjs',
            'apps/activity/README.md',
            'apps/activity/package.json',
            'apps/activity/tsconfig.json',
            'apps/activity/index.html',
            'apps/activity/src/app.ts',
            'apps/activity/src/main.ts',
            'apps/activity/src/style.css',
            'apps/activity/vite.config.mjs',
        ]
        for number, boundary in enumerate(expected, start=29):
            decision = f'DEC-{number:04d}'
            with self.subTest(decision=decision):
                matches = [r['boundary'] for r in records
                           if r['id'] == decision and r['revision'] == 1]
                self.assertEqual(matches, [boundary])

    def test_scaffold_ids_stay_on_the_same_boundary_across_revisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for number in range(51, 59):
            decision = f'DEC-{number:04d}'
            with self.subTest(decision=decision):
                boundaries = {r['boundary'] for r in records if r['id'] == decision}
                self.assertEqual(len(boundaries), 1)
