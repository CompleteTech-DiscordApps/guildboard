import importlib.util
import json
import os
import shutil
import subprocess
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
    def make_projects(self):
        projects = {
            'audit-root': scan.ROOT,
            'audit-canvas': scan.ROOT / 'research-fixtures/canvas',
            'audit-database': scan.ROOT / 'database',
        }
        for kind, project in projects.items():
            project.mkdir(parents=True, exist_ok=True)
            (project / 'package.json').write_text(json.dumps({'name': kind}))
            (project / 'package-lock.json').write_text('{"lockfileVersion": 3, "packages": {}}')
        return projects

    def test_audit_requires_local_manifest_and_lockfile(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            projects = self.make_projects()
            for kind, project in projects.items():
                for name in ('package.json', 'package-lock.json'):
                    file = project / name
                    for linked in (False, True):
                        with self.subTest(kind=kind, name=name, linked=linked):
                            backup = file.rename(project / 'backup')
                            if linked:
                                file.symlink_to(backup)
                            runner.reset_mock()
                            status = scan.main()
                            backup.replace(file)
                            self.assertEqual(status, 1)
                            self.assertEqual([call.args[0] for call in runner.call_args_list],
                                             ['secret', 'static', *(k for k in projects if k != kind)])

    def test_audit_rejects_redirected_canvas_directory(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            canvas = self.make_projects()['audit-canvas']
            for project in (canvas, canvas.parent):
                with self.subTest(project=project.name):
                    target = project.rename(project.with_name('redirect'))
                    project.symlink_to(target, target_is_directory=True)
                    runner.reset_mock()
                    self.assertEqual(scan.main(), 1)
                    self.assertEqual([call.args[0] for call in runner.call_args_list],
                                     ['secret', 'static', 'audit-root', 'audit-database'])
                    project.unlink()
                    target.rename(project)

    @unittest.skipUnless(shutil.which('npm'), 'npm not installed')
    def test_audit_ignores_parent_workspace(self):
        source = scan.ROOT / 'research-fixtures/canvas'
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)):
            projects = self.make_projects()
            canvas = projects['audit-canvas']
            for name in ('package.json', 'package-lock.json'):
                shutil.copyfile(source / name, canvas / name)
            (canvas.parent / 'package.json').write_text('{"private":true,"workspaces":["canvas"]}')
            (canvas.parent / 'package-lock.json').write_text('{"lockfileVersion":3,"packages":{}}')
            totals = {}

            def audit(kind, command, cwd, env=None):
                if kind.startswith('audit-'):
                    result = subprocess.run([*command, '--offline'], cwd=cwd, env=env,
                                            capture_output=True, text=True, timeout=60, check=True)
                    totals[kind] = json.loads(result.stdout)['metadata']['dependencies']['total']
                return True

            with patch.object(scan, 'run_scan', side_effect=audit):
                self.assertEqual(scan.main(), 0)
            self.assertGreater(totals['audit-canvas'], 0)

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
        with patch.object(scan, 'run_scan', side_effect=[False, True, True, True, True]) as runner:
            self.assertEqual(scan.main(), 1)
            self.assertEqual([call.args[0] for call in runner.call_args_list],
                             ['secret', 'static', 'audit-root', 'audit-canvas', 'audit-database'])

    def test_published_scanner_pin(self):
        workflow = (path.parents[2] / '.github/workflows/security-scans.yml').read_text()
        self.assertIn('semgrep==1.140.0', workflow)
        self.assertIn('pydantic==2.12.5', workflow)
        self.assertNotIn('semgrep==1.115.0', workflow)

    def test_secret_profile_and_suppressions(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)):
            self.make_projects()
            def inspect(kind, command, cwd, *args):
                if kind == 'secret':
                    self.assertEqual(Path(command[command.index('--config') + 1]).read_text(),
                                     '[extend]\nuseDefault = true\n')
                    self.assertIn('--ignore-gitleaks-allow', command)
                    self.assertNotEqual(command[command.index('--gitleaks-ignore-path') + 1], str(cwd))
                return True
            with patch.object(scan, 'run_scan', side_effect=inspect) as runner:
                self.assertEqual(scan.main(), 0)
                self.assertEqual(runner.call_count, 5)
                (Path(directory) / '.gitleaksignore').write_text('ignored')
                self.assertEqual(scan.main(), 1)
                self.assertEqual(runner.call_count, 9)

    def test_audits_enforce_full_scope_and_reject_project_config(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.dict(os.environ, {'npm_config_omit': 'dev', 'NODE_ENV': 'production'}), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            self.make_projects()
            self.assertEqual(scan.main(), 0)
            for call in runner.call_args_list[2:]:
                command, env = call.args[1], call.args[3]
                self.assertEqual(command[command.index('--prefix') + 1], str(call.args[2].absolute()))
                for flag in ['--include=dev', '--include=optional', '--include=peer',
                             '--package-lock=true', '--registry=https://registry.npmjs.org/']:
                    self.assertIn(flag, command)
                self.assertNotIn('npm_config_omit', env)
                self.assertNotIn('NODE_ENV', env)
                self.assertIn('NPM_CONFIG_USERCONFIG', env)
                self.assertIn('NPM_CONFIG_GLOBALCONFIG', env)
            (Path(directory) / '.npmrc').write_text('omit=dev')
            self.assertEqual(scan.main(), 1)
            self.assertEqual(runner.call_count, 7)
            (Path(directory) / '.npmrc').unlink()
            canvas = Path(directory) / 'research-fixtures/canvas'
            (canvas / '.npmrc').write_text('registry=https://example.invalid/')
            self.assertEqual(scan.main(), 1)
            self.assertEqual(runner.call_count, 11)

    def test_shrinkwrap_blocks_only_the_affected_audit(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            projects = self.make_projects()
            for kind, project in projects.items():
                for target in (None, 'package-lock.json', 'missing'):
                    with self.subTest(kind=kind, target=target):
                        shrinkwrap = project / 'npm-shrinkwrap.json'
                        if target is None:
                            shrinkwrap.write_text('{"lockfileVersion": 3, "packages": {}}')
                        else:
                            shrinkwrap.symlink_to(target)
                        runner.reset_mock()
                        status = scan.main()
                        shrinkwrap.unlink()
                        self.assertEqual(status, 1)
                        self.assertEqual([(call.args[0], call.args[2]) for call in runner.call_args_list
                                          if call.args[0].startswith('audit-')],
                                         [(k, d) for k, d in projects.items() if k != kind])

    def test_static_rejects_nested_ignore_files_and_symlinks(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)), \
             patch.object(scan, 'run_scan', return_value=True) as runner:
            self.make_projects()
            nested = Path(directory) / 'nested'
            nested.mkdir()
            for symlink in (False, True):
                ignore = nested / '.semgrepignore'
                if symlink:
                    ignore.symlink_to('missing')
                else:
                    ignore.write_text('*.js')
                self.assertEqual(scan.main(), 1)
                self.assertNotIn('static', [call.args[0] for call in runner.call_args_list])
                ignore.unlink()
            self.assertEqual(scan.main(), 0)
            self.assertIn('static', [call.args[0] for call in runner.call_args_list])

    @unittest.skipUnless(shutil.which('semgrep'), 'pinned Semgrep not installed')
    def test_real_static_findings_are_stable_and_cannot_be_suppressed(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(scan, 'ROOT', Path(directory)):
            self.make_projects()
            root = Path(directory)
            (root / 'named.js').write_text('import { exec, execSync } from "node:child_process";\nexec(x);\nexecSync(x);\n')
            (root / 'namespace.js').write_text('import * as cp from "node:child_process";\ncp.exec(x);\ncp.execSync(x);\n')
            (root / 'alias.js').write_text('import { exec as run, execSync as runSync } from "node:child_process";\nrun(x);\nrunSync(x);\n')
            (root / 'eval.js').write_text('eval(x); // nosemgrep\n')
            runs = []
            def execute(kind, command, cwd, *args):
                if kind == 'static':
                    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, timeout=120)
                    runs.append((json.loads(result.stdout), scan.findings(kind, result.stdout, result.returncode)))
                return True
            with patch.object(scan, 'run_scan', side_effect=execute):
                self.assertEqual(scan.main(), 0)
                self.assertEqual(scan.main(), 0)
            self.assertEqual(sorted(runs[0][1]), sorted(runs[1][1]))
            findings = runs[0][0]['results']
            self.assertEqual(len(findings), 7)
            self.assertEqual({item['check_id'] for item in findings}, {'dynamic-code-evaluation', 'shell-command-execution'})
            self.assertEqual(sorted(item['path'] for item in findings), ['alias.js', 'alias.js', 'eval.js', 'named.js', 'named.js', 'namespace.js', 'namespace.js'])

    @unittest.skipUnless(shutil.which('gitleaks'), 'pinned Gitleaks not installed')
    def test_real_secret_baseline_exceptions_are_exact(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / 'gitleaks.toml'
            config.write_text('[extend]\nuseDefault = true\n')
            result = subprocess.run(['gitleaks', 'dir', '--no-banner', '--exit-code', '10',
                                     '--report-format', 'json', '--report-path', '-', '--config', str(config),
                                     '--gitleaks-ignore-path', directory, '--ignore-gitleaks-allow', '.'],
                                    cwd=scan.ROOT, capture_output=True, text=True, timeout=120)
            fingerprints = scan.findings('secret', result.stdout, result.returncode)
            self.assertTrue(set(entry['fingerprint'] for entry in scan.EXCEPTIONS).issubset(fingerprints))
            self.assertEqual(scan.unexcepted('secret', fingerprints, scan.EXCEPTIONS, date(2026, 12, 26)), [])
            self.assertEqual(scan.unexcepted('secret', fingerprints + ['f' * 64], scan.EXCEPTIONS, date(2026, 12, 26)), ['f' * 64])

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
