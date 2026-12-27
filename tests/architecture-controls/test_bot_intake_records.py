import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class BotIntakeRecordsTests(unittest.TestCase):
    def test_intake_boundary_changes_are_recorded(self):
        records = json.loads((ROOT / 'docs/architecture-controls/decisions.json').read_text())['records']
        expected = {
            'apps/bot/README.md': ('b0f54638dad3d615fd72f012024921b3348b5c981130cf841e87c38055256bd0', '96bbbf1b793319809c3a9ce7e7c7f4778a8c4e11f177d92aa9999e069733949f'),
            'apps/bot/package.json': ('970cb9fcd1984d7d69b2a3c4af00242e54b4762e018f707b427c9a9e479edea3', 'b2f8df79c2c610f98f791f75cafefe7eb10d6099e4a178972fafacd40a659a75'),
            'apps/bot/src/index.ts': ('9bc09c5598267291cd1ee9db2c66e83c50d173f82cd3ae08753478ad1f68e67d', '944958943cbe4de7d7a768b6e26803ad311ea1ed584dac4349572e1861eec46b'),
            'apps/bot/test/intake.test.mjs': (None, 'd78c44ea891f3d21839c73f966d6acd7a5def5aa02e32229efe1ed5029403cbf'),
        }
        for path, (old, new) in expected.items():
            with self.subTest(path=path):
                matches = [r for r in records if r['boundary'] == path and r['old_sha256'] == old and r['new_sha256'] == new]
                self.assertEqual(len(matches), 1)
                self.assertIn('docs/adr/0120-api-and-bot.md', matches[0]['controls'])
                self.assertIn('apps/bot/test/intake.test.mjs', matches[0]['test_evidence'])
