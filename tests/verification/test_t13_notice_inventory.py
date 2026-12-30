"""Offline release notice inventory comparison (GB-T13.03.02.V1)."""

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / 'scripts' / 'verification' / 't13_notice_inventory.py'
EXCEPTIONS = REPO / 'docs' / 'evidence' / 'license-exceptions.json'

spec = importlib.util.spec_from_file_location('t13_notice_inventory', SCRIPT)
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)


def candidate(name, version, license_value='MIT', development_only=False):
    return {'name': name, 'version': version, 'license': license_value,
            'development_only': development_only}


def notice(notice_id, text, pairs):
    return {'id': notice_id, 'text': text,
            'components': [{'name': name, 'version': version} for name, version in pairs]}


class ComparisonTests(unittest.TestCase):
    def compare(self, components, notices, scope='product', exceptions=None):
        return inventory.compare_inventory(
            {'schema_version': 1, 'scope': scope, 'components': components},
            {'schema_version': 1, 'notices': notices},
            exceptions if exceptions is not None else {},
        )

    def test_exact_versions_and_multiple_versions_are_independent(self):
        result = self.compare(
            [candidate('alpha', '1.0'), candidate('alpha', '2.0')],
            [notice('alpha-v1', 'Copyright Alpha', [('alpha', '1.0')])],
        )
        self.assertEqual([item['notice_status'] for item in result['components']],
                         ['notice-present', 'missing-required-notice'])
        self.assertEqual(result['components'][1]['status'], 'missing-required-notice')

    def test_absent_component_and_mismatched_version_are_distinct(self):
        result = self.compare(
            [candidate('alpha', '2.0')],
            [notice('old', 'Alpha old notice', [('alpha', '1.0')]),
             notice('gone', 'Gone notice', [('gone', '1.0')])],
        )
        by_id = {item['notice_id']: item['status'] for item in result['unmatched_notices']}
        self.assertEqual(by_id, {'old': 'mismatched-version', 'gone': 'absent-component'})

    def test_shared_notice_text_is_deduplicated_without_losing_references(self):
        text = 'Shared copyright and permission notice'
        result = self.compare(
            [candidate('alpha', '1'), candidate('beta', '1')],
            [notice('shared', text, [('alpha', '1'), ('beta', '1')])],
        )
        self.assertEqual([item['status'] for item in result['components']],
                         ['notice-present', 'notice-present'])
        self.assertEqual(result['notice_text_count'], 1)
        self.assertEqual(result['notice_reference_count'], 2)

    def test_development_only_component_has_no_distribution_notice_requirement(self):
        result = self.compare([candidate('devtool', '1', development_only=True)], [])
        item = result['components'][0]
        self.assertEqual(item['status'], 'development-only')
        self.assertEqual(item['notice_status'], 'not-required')

    def test_unknown_license_waits_for_human_review_even_with_notice(self):
        result = self.compare(
            [candidate('mystery', '1', 'MadeUp-9')],
            [notice('mystery', 'Some text', [('mystery', '1')])],
        )
        item = result['components'][0]
        self.assertEqual(item['status'], 'awaiting-human-review')
        self.assertEqual(item['notice_status'], 'notice-present')
        self.assertFalse(result['legal_approval_inferred'])

    def test_missing_license_is_undetermined_and_prohibited_license_is_rejected(self):
        result = self.compare([candidate('unknown', '1', None),
                               candidate('blocked', '1', 'GPL-3.0-only')], [])
        by_name = {item['name']: item for item in result['components']}
        self.assertEqual(by_name['unknown']['status'], 'awaiting-human-review')
        self.assertEqual(by_name['unknown']['notice_status'], 'undetermined')
        self.assertEqual(by_name['blocked']['status'], 'policy-prohibited')

    def test_allowed_license_without_notice_is_reported_as_missing(self):
        result = self.compare([candidate('alpha', '1')], [])
        self.assertEqual(result['components'][0]['status'], 'missing-required-notice')

    def test_research_exception_does_not_apply_to_product_scope(self):
        exc = {('dompurify', '3.5.1', '(MPL-2.0 OR Apache-2.0)'): 'research-only'}
        component = candidate('dompurify', '3.5.1', '(MPL-2.0 OR Apache-2.0)')
        research = self.compare([component], [], scope='research', exceptions=exc)['components'][0]
        product = self.compare([component], [], scope='product', exceptions=exc)['components'][0]
        self.assertTrue(research['research_exception_applies'])
        self.assertFalse(product['research_exception_applies'])
        self.assertEqual(research['status'], 'awaiting-human-review')
        self.assertEqual(product['status'], 'awaiting-human-review')

    def test_invalid_scope_and_duplicate_candidate_identity_are_rejected(self):
        with self.assertRaises(inventory.InputError):
            self.compare([candidate('a', '1')], [], scope='production')
        with self.assertRaises(inventory.InputError):
            self.compare([candidate('a', '1'), candidate('a', '1')], [])


class CliTests(unittest.TestCase):
    def test_cli_reports_input_error_without_traceback(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'candidate.json').write_text('{bad', encoding='utf-8')
            (root / 'notice.json').write_text('{"schema_version":1,"notices":[]}', encoding='utf-8')
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), 'candidate.json', 'notice.json', '--exceptions', 'none.json'],
                cwd=root, capture_output=True, text=True, timeout=10,
            )
        self.assertEqual(proc.returncode, 2)
        self.assertIn('input error:', proc.stderr)
        self.assertNotIn('Traceback', proc.stderr)


if __name__ == '__main__':
    unittest.main()
