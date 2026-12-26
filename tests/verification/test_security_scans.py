import importlib.util
import json
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

path = Path(__file__).resolve().parents[2] / 'scripts/verification/check_security_scans.py'
spec = importlib.util.spec_from_file_location('security_scans', path)
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)


class SecurityScans(unittest.TestCase):
    def test_clean_and_findings(self):
        self.assertEqual(scan.findings('secret', '[]', 0), [])
        self.assertEqual(len(scan.findings('secret', '[{"Secret":"sensitive"}]', 10)), 1)
        self.assertEqual(len(scan.findings('static', '{"results":[{"check_id":"x"}],"errors":[]}', 1)), 1)
        self.assertEqual(len(scan.findings('audit', '{"vulnerabilities":{"pkg":{}}}', 1)), 1)

    def test_bad_output_or_scanner_failure_fails_closed(self):
        for kind, data, code in [('secret', 'bad', 0), ('static', '{"results":[],"errors":[{}]}', 0), ('audit', '{}', 0), ('secret', '[]', 2), ('audit', '{"vulnerabilities":{}}', 1)]:
            with self.subTest(kind=kind, data=data), self.assertRaises(ValueError):
                scan.findings(kind, data, code)

    def test_exceptions_are_scoped_and_expire(self):
        digest = 'a' * 64
        exception = {'kind': 'secret', 'fingerprint': digest, 'expires': '2026-12-31', 'reason': 'reviewed test'}
        self.assertEqual(scan.unexcepted('secret', [digest], [exception], date(2026, 12, 26)), [])
        self.assertEqual(scan.unexcepted('static', [digest], [exception], date(2026, 12, 26)), [digest])
        for bad in [dict(exception, expires='2026-12-25'), dict(exception, expires=''), dict(exception, reason=''), dict(exception, fingerprint='*')]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                scan.unexcepted('secret', [digest], [bad], date(2026, 12, 26))

    def test_all_scans_run_even_when_one_fails(self):
        with patch.object(scan, 'run_scan', side_effect=[False, True, True, True]) as runner:
            self.assertEqual(scan.main(), 1)
            self.assertEqual([call.args[0] for call in runner.call_args_list],
                             ['secret', 'static', 'audit-root', 'audit-canvas'])

    def test_published_scanner_pin(self):
        workflow = (path.parents[2] / '.github/workflows/security-scans.yml').read_text()
        self.assertIn('semgrep==1.140.0', workflow)
        self.assertIn('pydantic==2.12.5', workflow)
        self.assertNotIn('semgrep==1.115.0', workflow)

    def test_secret_profile_and_suppressions(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)):
            def inspect(kind, command, cwd, *args):
                if kind == 'secret':
                    self.assertEqual(Path(command[command.index('--config') + 1]).read_text(),
                                     '[extend]\nuseDefault = true\n')
                    self.assertIn('--ignore-gitleaks-allow', command)
                    self.assertNotEqual(command[command.index('--gitleaks-ignore-path') + 1], str(cwd))
                return True
            with patch.object(scan, 'run_scan', side_effect=inspect) as runner:
                self.assertEqual(scan.main(), 0)
                self.assertEqual(runner.call_count, 4)
                (Path(directory) / '.gitleaksignore').write_text('ignored')
                self.assertEqual(scan.main(), 1)
                self.assertEqual(runner.call_count, 7)

    def test_audits_enforce_full_scope_and_reject_project_config(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.dict(os.environ, {'npm_config_omit': 'dev', 'NODE_ENV': 'production'}), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            self.assertEqual(scan.main(), 0)
            for call in runner.call_args_list[2:]:
                command, env = call.args[1], call.args[3]
                for flag in ['--include=dev', '--include=optional', '--include=peer',
                             '--package-lock=true', '--registry=https://registry.npmjs.org/']:
                    self.assertIn(flag, command)
                self.assertNotIn('npm_config_omit', env)
                self.assertNotIn('NODE_ENV', env)
                self.assertIn('NPM_CONFIG_USERCONFIG', env)
                self.assertIn('NPM_CONFIG_GLOBALCONFIG', env)
            (Path(directory) / '.npmrc').write_text('omit=dev')
            self.assertEqual(scan.main(), 1)
            self.assertEqual(runner.call_count, 6)
            (Path(directory) / '.npmrc').unlink()
            canvas = Path(directory) / 'research-fixtures/canvas'
            canvas.mkdir(parents=True)
            (canvas / '.npmrc').write_text('registry=https://example.invalid/')
            self.assertEqual(scan.main(), 1)
            self.assertEqual(runner.call_count, 9)

    def test_timeout_and_partial_scan_fail(self):
        with patch.object(scan.subprocess, 'run', side_effect=scan.subprocess.TimeoutExpired('scanner', 1)):
            self.assertFalse(scan.run_scan('secret', ['scanner'], '.'))
        with self.assertRaises(ValueError):
            scan.findings('secret', '[{"Secret":"hidden"}]', 1)

    def test_diagnostics_never_include_scanner_output(self):
        with patch.object(scan.subprocess, 'run', return_value=type('Result', (), {'stdout': 'secret-value', 'returncode': 2})()), patch('builtins.print') as output:
            self.assertFalse(scan.run_scan('secret', ['scanner'], '.'))
            self.assertNotIn('secret-value', str(output.call_args_list))


if __name__ == '__main__':
    unittest.main()
