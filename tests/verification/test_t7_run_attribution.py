import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'scripts/verification/t7_run_attribution.py'
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
SCREENSHOT = ROOT / 'docs/research/t7-fixture.png'


class AttributionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.record = json.loads(EVIDENCE.read_text())
        self.path = self.directory / 'record.json'
        self.shot = self.directory / 'screenshot.png'
        self.shot.write_bytes(SCREENSHOT.read_bytes())

    def run_record(self, text=None):
        self.path.write_text(json.dumps(self.record) if text is None else text)
        before = {p.name: p.read_bytes() for p in self.directory.iterdir()}
        result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(self.path), str(self.shot)],
                                cwd=self.directory, text=True, capture_output=True)
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.directory.iterdir()})
        return result

    def test_real_record_and_separate_attribution(self):
        result = self.run_record()
        self.assertEqual(result.returncode, 0, result.stderr)
        for value in ('149.0.7827.22', '155.0.8059.84', 'blocked-or-failed',
                      '07f3e25575b9a3a89704a9f7835a846ba3664bce',
                      'No real Discord iframe/client', 'historical', 'fallback'):
            self.assertIn(value, result.stdout)
        self.assertIn('not recorded', result.stdout)

    def test_conflicts_and_missing_fields(self):
        campaign = self.record['campaign_verifications'][0]
        mutations = [
            (campaign['local_browser_fallback'], 'tested_head', '0' * 40),
            (self.record['browser_result'], 'limitations', []),
            (campaign['local_browser_fallback'], 'limitations', []),
            (campaign, 'limitation', ''),
            (campaign['local_browser_fallback'], 'evidence_kind', 'production'),
            (self.record['browser_result'], 'evidence_kind', 'production'),
            (campaign['docker_harness'], 'result', 'pass'),
            (self.record, 'result', 'fail'),
        ]
        for obj, key, value in mutations:
            with self.subTest(key=key, value=value):
                old = obj[key]
                obj[key] = value
                self.assertNotEqual(self.run_record().returncode, 0)
                obj[key] = old

    def test_corrupt_screenshot_and_malformed_input(self):
        self.shot.write_bytes(b'corrupt')
        self.assertNotEqual(self.run_record().returncode, 0)
        self.shot.write_bytes(SCREENSHOT.read_bytes())
        for text in ('{', '[]', '{"campaign_verifications": [null]}'):
            with self.subTest(text=text):
                self.assertNotEqual(self.run_record(text).returncode, 0)

    def test_default_command(self):
        result = subprocess.run([sys.executable, '-B', str(SCRIPT)], cwd=self.directory,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(list(self.directory.iterdir()), [self.shot])


if __name__ == '__main__':
    unittest.main()
