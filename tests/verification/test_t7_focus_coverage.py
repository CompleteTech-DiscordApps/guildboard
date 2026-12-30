import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_focus_coverage import SCENARIOS, report

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
SCRIPT = ROOT / 'scripts/verification/t7_focus_coverage.py'


class FocusCoverageTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(EVIDENCE.read_text())

    def test_scenarios_are_named_in_browser_checks(self):
        source = (ROOT / "tests/research/t7-browser-checks.js").read_text()
        for name in SCENARIOS:
            self.assertIn("check('" + name + "'", source)

    def test_historical_gaps_are_independent_and_read_only(self):
        before = copy.deepcopy(self.data)
        runs = report(self.data)
        self.assertEqual(len(runs), 2)
        for run in runs.values():
            self.assertEqual(len(run['passed']), 7)
            self.assertEqual(len(run['missing']), 6)
            self.assertFalse(run['failed'])
            self.assertIn('asynchronous receipt retains focused object identity after list rebuild', run['missing'])
        self.assertEqual(self.data, before)

    def test_complete_synthetic_and_separate_runs(self):
        full = {'checks': [{'name': name, 'result': 'pass'} for name in SCENARIOS]}
        self.data['browser_result'] = full
        runs = report(self.data)
        self.assertEqual(len(runs['browser_result']['passed']), len(SCENARIOS))
        self.assertFalse(runs['browser_result']['missing'])
        self.assertEqual(len(runs['campaign_verifications[0].local_browser_fallback']['missing']), 6)

    def test_conflicting_duplicates_and_failed_observation(self):
        run = self.data['browser_result']
        name = SCENARIOS[0]
        run['checks'].append({'name': name, 'result': 'fail'})
        result = report(self.data)['browser_result']
        self.assertIn(name, result['duplicates'])
        self.assertNotIn(name, result['passed'])
        run['checks'].pop()
        next(c for c in run['checks'] if c['name'] == name)['result'] = 'fail'
        result = report(self.data)['browser_result']
        self.assertIn(name, result['failed'])
        self.assertNotIn(name, result['passed'])

    def test_malformed_duplicate_is_never_a_pass_in_either_order(self):
        name = SCENARIOS[0]
        for invalid in ({'name': name}, {'name': name, 'result': 'unknown'}):
            for checks in ([invalid, {'name': name, 'result': 'pass'}],
                           [{'name': name, 'result': 'pass'}, invalid]):
                with self.subTest(checks=checks):
                    self.data['browser_result']['checks'] = checks
                    result = report(self.data)['browser_result']
                    self.assertIn(name, result['duplicates'])
                    self.assertNotIn(name, result['passed'])
                    self.assertEqual(len(result['errors']), 1)

    def test_cli_rejects_duplicate_json_keys(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'evidence.json'
            full = [{'name': name, 'result': 'pass'} for name in SCENARIOS]
            self.data['browser_result']['checks'] = full
            self.data['campaign_verifications'][0]['local_browser_fallback']['checks'] = copy.deepcopy(full)
            clean = json.dumps(self.data)
            for fields in ('"result": "fail", "result": "pass"',
                           '"result": "pass", "result": "fail"'):
                with self.subTest(fields=fields):
                    path.write_text(clean.replace('"result": "pass"', fields, 1))
                    result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(path)],
                                            capture_output=True, text=True)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn('Cannot read evidence:', result.stderr)
                    self.assertEqual(result.stdout, '')

    def test_malformed_run_and_missing_fallback(self):
        self.data['browser_result'] = {'checks': [None]}
        self.data['campaign_verifications'] = []
        result = report(self.data)
        self.assertTrue(result['browser_result']['errors'])
        self.assertEqual(len(result['browser_result']['missing']), len(SCENARIOS))
        self.assertTrue(result['local_browser_fallback']['errors'])

    def test_cli_exits_and_does_not_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'evidence.json'
            text = json.dumps(self.data)
            path.write_text(text)
            command = [sys.executable, '-B', str(SCRIPT), str(path)]
            result = subprocess.run(command, cwd=tmp, capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn('missing', result.stdout)
            self.assertEqual(path.read_text(), text)
            self.data['browser_result']['checks'] = [{'name': n, 'result': 'pass'} for n in SCENARIOS]
            self.data['campaign_verifications'][0]['local_browser_fallback']['checks'] = copy.deepcopy(self.data['browser_result']['checks'])
            path.write_text(json.dumps(self.data))
            self.assertEqual(subprocess.run(command, cwd=tmp, capture_output=True).returncode, 0)
            self.assertEqual(subprocess.run(command + ['missing'], cwd=tmp, capture_output=True).returncode, 2)


if __name__ == '__main__':
    unittest.main()
