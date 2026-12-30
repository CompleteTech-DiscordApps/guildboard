import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_finding_followup import report, validate

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'scripts/verification/t7_finding_followup.py'


def sample():
    return {
        'version': 1,
        'supported_critical_tasks': ['task-a11y-01', 'task-a11y-03'],
        'observations': [
            {'finding': 'finding-keyboard', 'task': 'task-a11y-01',
             'environment': 'env-build-1', 'input_method': 'keyboard',
             'revision': 'build-a', 'severity': 'critical', 'source': 'manual',
             'result': 'pass', 'fixture_ref': 'fx_keyboard_01'},
            {'finding': 'finding-reader', 'task': 'task-a11y-01',
             'environment': 'env-build-1', 'input_method': 'screen-reader',
             'revision': 'build-a', 'severity': 'critical', 'source': 'manual',
             'result': 'fail', 'fixture_ref': 'fx_screen_reader_01'},
            {'finding': 'finding-auto', 'task': 'task-a11y-02',
             'environment': 'env-build-1', 'input_method': 'automated',
             'revision': 'build-a', 'severity': 'serious', 'source': 'automated',
             'result': 'fail', 'fixture_ref': 'fx_automated_01'},
            {'finding': 'finding-fixed', 'task': 'task-a11y-03',
             'environment': 'env-build-1', 'input_method': 'keyboard',
             'revision': 'build-a', 'severity': 'serious', 'source': 'manual',
             'result': 'fail', 'fixture_ref': 'fx_fixed_01'},
        ],
        'dispositions': [
            {'finding': 'finding-fixed', 'status': 'fixed',
             'task': 'task-a11y-03', 'environment': 'env-build-1',
             'input_method': 'keyboard', 'revision': 'build-b',
             'fixture_ref': 'fx_fix_01'},
        ],
        'retests': [
            # A pass on another input method/build does not clear this finding.
            {'finding': 'finding-fixed', 'task': 'task-a11y-03',
             'environment': 'env-build-1', 'input_method': 'pointer',
             'revision': 'build-b', 'result': 'pass', 'fixture_ref': 'fx_pointer_01'},
            # A repeat can be attempted in the exact context and remain blocked.
            {'finding': 'finding-fixed', 'task': 'task-a11y-03',
             'environment': 'env-build-1', 'input_method': 'keyboard',
             'revision': 'build-b', 'result': 'blocked', 'fixture_ref': 'fx_blocked_keyboard_01'},
            # The repeat is blocked, so the fix still lacks a passing matched repeat.
            {'finding': 'finding-reader', 'task': 'task-a11y-01',
             'environment': 'env-build-1', 'input_method': 'screen-reader',
             'revision': 'build-b', 'result': 'blocked', 'fixture_ref': 'fx_repeat_01'},
        ],
    }


class FindingFollowupTests(unittest.TestCase):
    def test_reports_keyboard_pass_and_screen_reader_blocker_separately(self):
        data = sample()
        before = copy.deepcopy(data)
        result = report(data)
        self.assertEqual(validate(data), [])
        self.assertEqual(data, before)
        blockers = result['critical_task_blockers']
        self.assertTrue(any(item['finding'] == 'finding-reader' for item in blockers))
        self.assertFalse(any(item['finding'] == 'finding-keyboard' for item in blockers))
        self.assertIn('finding-reader', json.dumps(result['highlights']))

    def test_serious_automated_finding_without_disposition_is_highlighted(self):
        result = report(sample())
        self.assertTrue(any(item['finding'] == 'finding-auto'
                            for item in result['automated_findings_without_disposition']))

    def test_cross_build_matching_repeat_resolves_control(self):
        data = sample()
        data['dispositions'].append({'finding': 'finding-reader', 'status': 'fixed',
                                     'task': 'task-a11y-01', 'environment': 'env-build-1',
                                     'input_method': 'screen-reader', 'revision': 'build-b',
                                     'fixture_ref': 'fx_fix_02'})
        data['retests'] = [r for r in data['retests'] if r['finding'] != 'finding-reader']
        data['retests'].append({'finding': 'finding-reader', 'task': 'task-a11y-01',
                                'environment': 'env-build-1', 'input_method': 'screen-reader',
                                'revision': 'build-b', 'result': 'pass',
                                'fixture_ref': 'fx_repeat_02'})
        result = report(data)
        self.assertFalse(any(item['finding'] == 'finding-reader'
                             for item in result['fixes_without_matching_retest']))

    def test_exact_context_repeat_resolves_without_erasing_history(self):
        data = sample()
        data['retests'] = [r for r in data['retests']
                           if not (r['finding'] == 'finding-fixed'
                                   and r['task'] == 'task-a11y-03'
                                   and r['environment'] == 'env-build-1'
                                   and r['input_method'] == 'keyboard')]
        data['retests'].append({'finding': 'finding-fixed', 'task': 'task-a11y-03',
                                'environment': 'env-build-1', 'input_method': 'keyboard',
                                'revision': 'build-b', 'result': 'pass',
                                'fixture_ref': 'fx_repeat_exact_01'})
        result = report(data)
        status = result['finding_statuses']['finding-fixed']
        self.assertTrue(status['resolved'])
        self.assertEqual(len(status['failed_observations']), 1)
        self.assertFalse(any(item['finding'] == 'finding-fixed'
                             for item in result['fixes_without_matching_retest']))
        self.assertFalse(any(item['finding'] == 'finding-fixed'
                             for item in result['critical_task_blockers']))

    def test_one_context_pass_does_not_resolve_finding_with_two_failed_contexts(self):
        data = sample()
        keyboard = copy.deepcopy(data['observations'][3])
        reader = copy.deepcopy(data['observations'][1])
        keyboard.update({'finding': 'finding-cross', 'task': 'task-a11y-04',
                         'result': 'fail', 'fixture_ref': 'fx_cross_keyboard_01'})
        reader.update({'finding': 'finding-cross', 'task': 'task-a11y-04',
                       'fixture_ref': 'fx_cross_reader_01'})
        data['supported_critical_tasks'] = ['task-a11y-04']
        data['observations'] = [keyboard, reader]
        data['dispositions'] = [{'finding': 'finding-cross', 'status': 'fixed',
                                 'task': 'task-a11y-04', 'environment': 'env-build-1',
                                 'input_method': 'keyboard', 'revision': 'build-b',
                                 'fixture_ref': 'fx_cross_fix_01'}]
        data['retests'] = [{'finding': 'finding-cross', 'task': 'task-a11y-04',
                            'environment': 'env-build-1', 'input_method': 'keyboard',
                            'revision': 'build-b', 'result': 'pass',
                            'fixture_ref': 'fx_cross_repeat_01'}]
        status = report(data)['finding_statuses']['finding-cross']
        self.assertFalse(status['resolved'])
        self.assertEqual({item['input_method'] for item in status['failed_observations']},
                         {'keyboard', 'screen-reader'})
        self.assertTrue(any(item['finding'] == 'finding-cross'
                            and item['input_method'] == 'screen-reader'
                            for item in report(data)['critical_task_blockers']))

    def test_closed_schema_rejects_unknown_top_level_key(self):
        data = sample()
        data['unexpected'] = 'not part of the v1 schema'
        self.assertTrue(validate(data))

    def test_blocked_repeat_and_other_input_do_not_clear_fixed_finding(self):
        result = report(sample())
        missing = result['fixes_without_matching_retest']
        self.assertTrue(any(item['finding'] == 'finding-fixed' for item in missing))
        status = result['finding_statuses']['finding-fixed']
        self.assertTrue(any(item['task'] == 'task-a11y-03'
                            and item['environment'] == 'env-build-1'
                            and item['input_method'] == 'keyboard'
                            and item['revision'] == 'build-b'
                            and item['result'] == 'blocked'
                            and item['fixture_ref'] == 'fx_blocked_keyboard_01'
                            for item in status['retests']))

    def test_invalid_opaque_reference_and_bad_shapes_are_rejected(self):
        data = sample()
        data['observations'][0]['fixture_ref'] = '/private/path'
        self.assertTrue(validate(data))
        for bad in (None, [], {'version': 1, 'observations': [None]}):
            with self.subTest(bad=bad):
                self.assertTrue(validate(bad))

    def test_cli_rejects_duplicate_json_keys_and_does_not_write_input(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'findings.json'
            text = json.dumps(sample())
            path.write_text(text)
            result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(path)],
                                    cwd=directory, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(path.read_text(), text)
            path.write_text(text.replace('"version": 1', '"version": 1, "version": 1', 1))
            result = subprocess.run([sys.executable, '-B', str(SCRIPT), str(path)],
                                    cwd=directory, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')


if __name__ == '__main__':
    unittest.main()
