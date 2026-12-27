from itertools import chain
import json
from pathlib import Path
import unittest

CONTROLS = Path(__file__).resolve().parents[2] / 'docs/architecture-controls'


class ActivityDecisionTests(unittest.TestCase):
    def test_decision_revisions_are_unique_after_merging_histories(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        keys = [(r['id'], r['revision']) for r in records]
        self.assertEqual(len(keys), len(set(keys)))

    def test_merged_element_auth_api_and_activity_decisions_match_the_baseline(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        baseline = json.loads((CONTROLS / 'baseline.json').read_text())['boundaries']
        for number in range(94, 114):
            decision = f'DEC-{number:04d}'
            with self.subTest(decision=decision):
                history = [r for r in records if r['id'] == decision]
                self.assertTrue(history)
                boundary = history[0]['boundary']
                self.assertEqual({r['boundary'] for r in history}, {boundary})
                self.assertEqual(history[-1]['new_sha256'], baseline[boundary])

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
        ]
        database = [
            'database/README.md',
            'database/migrations/0002_storage_and_migration_journal.sql',
            'database/package-lock.json',
            'database/package.json',
            'database/src/admission.ts',
            'database/src/cli.ts',
            'database/src/client.ts',
            'database/src/counters.ts',
            'database/src/errors.ts',
            'database/src/index.ts',
            'database/src/migrations.ts',
            'database/src/runner.ts',
            'database/src/transport.ts',
            'database/test/admission.test.ts',
            'database/test/counters-and-client.test.ts',
            'database/test/engine/migration_engine.ts',
            'database/test/migrations.test.ts',
            'database/test/transport.test.ts',
            'database/tsconfig.json',
        ]
        modes = [
            'packages/contracts/src/modes.ts',
            'packages/contracts/test/modes.test.mjs',
        ]
        config = [
            'packages/config/README.md',
            'packages/config/src/index.ts',
            'packages/config/test/config.test.ts',
            'packages/config/test/service-profiles.test.ts',
        ]
        activity = [
            'apps/activity/README.md',
            'apps/activity/package.json',
            'apps/activity/tsconfig.json',
            'apps/activity/index.html',
            'apps/activity/src/app.ts',
            'apps/activity/src/main.ts',
            'apps/activity/src/style.css',
            'apps/activity/vite.config.mjs',
        ]
        for number, boundary in chain(
            enumerate(expected, start=29),
            enumerate(database, start=69),
            enumerate(modes, start=88),
            enumerate(config, start=90),
            enumerate([
                'packages/contracts/src/version.ts',
                'packages/contracts/test/element.test.mjs',
            ], start=94),
            enumerate([
                'packages/auth/README.md',
                'packages/auth/package.json',
                'packages/auth/src/index.ts',
                'packages/auth/test/decision.test.ts',
                'packages/auth/tsconfig.json',
            ], start=96),
            enumerate(activity, start=106),
        ):
            decision = f'DEC-{number:04d}'
            with self.subTest(decision=decision):
                matches = [r['boundary'] for r in records
                           if r['id'] == decision and r['revision'] == 1]
                self.assertEqual(matches, [boundary])

    def test_updated_test_files_keep_their_decision_ids(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for decision, boundary in (
            ('DEC-0042', 'apps/bot/test/intake.test.mjs'),
            ('DEC-0046', 'packages/contracts/package.json'),
            ('DEC-0050', 'packages/contracts/test/core.test.mjs'),
            ('DEC-0068', 'packages/contracts/test/ephemeral.test.mjs'),
            ('DEC-0089', 'packages/contracts/test/modes.test.mjs'),
            ('DEC-0095', 'packages/contracts/test/element.test.mjs'),
            ('DEC-0105', 'apps/api/test/app.test.mjs'),
        ):
            with self.subTest(decision=decision):
                revisions = [r for r in records if r['id'] == decision and r['revision'] in (1, 2)]
                self.assertEqual([(r['revision'], r['boundary']) for r in revisions],
                                 [(1, boundary), (2, boundary)])
                self.assertEqual(revisions[0]['new_sha256'], revisions[1]['old_sha256'])

    def test_scaffold_ids_stay_on_the_same_boundary_across_revisions(self):
        records = json.loads((CONTROLS / 'decisions.json').read_text())['records']
        for number in range(106, 114):
            decision = f'DEC-{number:04d}'
            with self.subTest(decision=decision):
                boundaries = {r['boundary'] for r in records if r['id'] == decision}
                self.assertEqual(len(boundaries), 1)
                self.assertTrue(boundaries.pop().startswith('apps/activity/'))
