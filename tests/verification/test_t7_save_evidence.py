import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_save_evidence import CASES, validate

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
INITIAL = ROOT / 'docs/research/t7-browser-initial-evidence.json'
SCRIPT = ROOT / 'scripts/verification/t7_save_evidence.py'


class SaveEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(EVIDENCE.read_text(encoding='utf-8'))
        self.initial = json.loads(INITIAL.read_text(encoding='utf-8'))
        self.runs = [
            ('browser_result', self.data['browser_result']),
            ('local_browser_fallback', self.data['campaign_verifications'][0]['local_browser_fallback']),
        ]

    def test_recorded_runs_and_older_capture_are_distinguished(self):
        before = copy.deepcopy(self.data)
        initial_before = copy.deepcopy(self.initial)
        errors, coverage = validate(self.data, self.initial)
        self.assertEqual(errors, [])
        self.assertEqual(coverage['current_runs'], 2)
        self.assertEqual(coverage['historical_without_scenario'], 1)
        self.assertEqual(self.data, before)
        self.assertEqual(self.initial, initial_before)

    def test_each_required_step_must_be_present_once_and_pass(self):
        for label, run in self.runs:
            for name in CASES:
                with self.subTest(run=label, case=name):
                    case = next(item for item in run['checks'] if item['name'] == name)
                    run['checks'].remove(case)
                    errors, _ = validate(self.data, self.initial)
                    self.assertTrue(any(label in error and name in error and 'missing' in error
                                        for error in errors), errors)
                    run['checks'].append(case)

                    run['checks'].append(copy.deepcopy(case))
                    errors, _ = validate(self.data, self.initial)
                    self.assertTrue(any(label in error and name in error and 'duplicate' in error
                                        for error in errors), errors)
                    run['checks'].pop()

                    case['result'] = 'fail'
                    errors, _ = validate(self.data, self.initial)
                    self.assertTrue(any(label in error and name in error and 'passing' in error
                                        for error in errors), errors)
                    case['result'] = 'pass'

    def test_rejection_must_precede_explicit_receipt_promotion(self):
        rejection, promotion = CASES[-2:]
        for label, run in self.runs:
            with self.subTest(run=label):
                checks = run['checks']
                reject_index = next(i for i, item in enumerate(checks) if item['name'] == rejection)
                promote_index = next(i for i, item in enumerate(checks) if item['name'] == promotion)
                checks[reject_index], checks[promote_index] = checks[promote_index], checks[reject_index]
                errors, _ = validate(self.data, self.initial)
                self.assertTrue(any(label in error and 'order' in error for error in errors), errors)
                checks[reject_index], checks[promote_index] = checks[promote_index], checks[reject_index]

    def test_fragments_from_separate_runs_do_not_complete_each_other(self):
        first = self.runs[0][1]['checks']
        second = self.runs[1][1]['checks']
        first_names = {item['name'] for item in first}
        # Both runs retain some required observations, but neither may borrow
        # the missing steps from the other run.
        for item in list(first):
            if item['name'] in CASES[:3]:
                first.remove(item)
        for item in list(second):
            if item['name'] in CASES[3:]:
                second.remove(item)
        self.assertTrue(set(CASES[:3]) <= first_names)
        errors, _ = validate(self.data, self.initial)
        self.assertTrue(any('browser_result' in error and 'missing' in error for error in errors), errors)
        self.assertTrue(any('local_browser_fallback' in error and 'missing' in error for error in errors), errors)

    def test_partial_current_run_is_not_misclassified_as_historical(self):
        run = self.runs[0][1]
        run['checks'] = [item for item in run['checks'] if item['name'] != CASES[0]]
        errors, coverage = validate(self.data, self.initial)
        self.assertTrue(any('browser_result' in error and CASES[0] in error for error in errors), errors)
        self.assertEqual(coverage['historical_without_scenario'], 1)

    def test_diagnostics_do_not_echo_fixture_values_and_cli_is_read_only(self):
        run = self.runs[0][1]
        run['checks'] = [item for item in run['checks'] if item['name'] != CASES[0]]
        errors, _ = validate(self.data, self.initial)
        self.assertFalse(any('Accessible next action' in error for error in errors))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'evidence.json'
            path.write_text(json.dumps(self.data), encoding='utf-8')
            before = path.read_bytes()
            result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(path), str(INITIAL)],
                                    cwd=tmp, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn('Accessible next action', result.stderr)
            self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
