"""Exercise local audit exception handling with synthetic scanner output."""

import hashlib
import importlib.util
import io
import json
import subprocess
import unittest
from contextlib import redirect_stdout
from datetime import date
from pathlib import Path
from unittest.mock import patch


path = Path(__file__).resolve().parents[2] / 'scripts/verification/check_security_scans.py'
spec = importlib.util.spec_from_file_location('t9_scanner', path)
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)

SCOPES = ('audit-root', 'audit-canvas', 'audit-database')
DAY = date(2026, 12, 26)
DETAIL = {'severity': 'high', 'via': [{'title': 'RAW_DETAIL_MARKER', 'range': '<2'}]}
OTHER = {'severity': 'low', 'via': [{'title': 'RAW_OTHER_MARKER'}]}


def digest(package, detail):
    item = {'package': package, 'detail': detail}
    return hashlib.sha256(json.dumps(item, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def exception(scope, package='synthetic-one', detail=DETAIL, expires='2026-12-26'):
    return {'kind': scope, 'fingerprint': digest(package, detail),
            'expires': expires, 'reason': 'synthetic test'}


class ScannerExceptions(unittest.TestCase):
    def run_report(self, scope, vulnerabilities, entries, today=DAY):
        report = json.dumps({'vulnerabilities': vulnerabilities})
        result = subprocess.CompletedProcess(['npm', 'audit'], 1, report, 'RAW_STDERR_MARKER')
        output = io.StringIO()
        with patch.object(scan.subprocess, 'run', return_value=result) as runner, \
             patch.object(scan, 'EXCEPTIONS', entries), patch.object(scan, 'date') as clock, \
             redirect_stdout(output):
            clock.today.return_value = today
            clock.fromisoformat.side_effect = date.fromisoformat
            passed = scan.run_scan(scope, ['npm', 'audit', '--json'], '.', env={'TEST': '1'})
        runner.assert_called_once_with(['npm', 'audit', '--json'], cwd='.',
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                       text=True, timeout=600, check=False, env={'TEST': '1'})
        text = output.getvalue()
        for raw in ('RAW_DETAIL_MARKER', 'RAW_OTHER_MARKER', 'RAW_STDERR_MARKER',
                    'synthetic-one', 'synthetic-two', 'synthetic-renamed'):
            self.assertNotIn(raw, text)
        return passed, text

    def test_scope_and_expiry_day(self):
        findings = {'synthetic-one': DETAIL, 'synthetic-two': OTHER}
        first, second = digest('synthetic-one', DETAIL), digest('synthetic-two', OTHER)
        for approved_scope in SCOPES:
            for scope in SCOPES:
                with self.subTest(approved=approved_scope, scope=scope):
                    passed, output = self.run_report(scope, findings, [exception(approved_scope)])
                    self.assertFalse(passed)
                    remaining = [second] if scope == approved_scope else [first, second]
                    self.assertEqual(output, f'{scope}: {len(remaining)} finding(s); redacted fingerprints:\n'
                                     + ''.join(f'{item}\n' for item in remaining))
            with self.subTest(all_approved=approved_scope):
                entries = [exception(approved_scope), exception(approved_scope, 'synthetic-two', OTHER)]
                self.assertEqual(self.run_report(approved_scope, findings, entries),
                                 (True, f'{approved_scope}: passed\n'))

    def test_canonical_keys_changed_details_and_package_identity(self):
        reordered = {'via': [{'range': '<2', 'title': 'RAW_DETAIL_MARKER'}], 'severity': 'high'}
        changed = {'severity': 'critical', 'via': [{'title': 'RAW_DETAIL_MARKER', 'range': '<2'}]}
        for scope in SCOPES:
            for package, detail, matches in (('synthetic-one', reordered, True),
                                              ('synthetic-one', changed, False),
                                              ('synthetic-renamed', DETAIL, False)):
                with self.subTest(scope=scope, package=package, matches=matches):
                    findings = {package: detail, 'synthetic-two': OTHER}
                    remaining = [digest('synthetic-two', OTHER)]
                    if not matches:
                        remaining.insert(0, digest(package, detail))
                    passed, output = self.run_report(scope, findings, [exception(scope)])
                    self.assertFalse(passed)
                    self.assertEqual(output, f'{scope}: {len(remaining)} finding(s); redacted fingerprints:\n'
                                     + ''.join(f'{item}\n' for item in remaining))

    def test_expired_duplicate_and_later_malformed_fail_closed(self):
        findings = {'synthetic-one': DETAIL, 'synthetic-two': OTHER}
        for scope in SCOPES:
            valid = exception(scope)
            for entries, today in (([valid], date(2026, 12, 27)),
                                   ([valid, dict(valid)], DAY),
                                   ([valid, {'kind': scope}], DAY)):
                with self.subTest(scope=scope, entries=entries, today=today):
                    self.assertEqual(self.run_report(scope, findings, entries, today),
                                     (False, f'{scope}: scan or report validation failed (details redacted)\n'))


if __name__ == '__main__':
    unittest.main()
