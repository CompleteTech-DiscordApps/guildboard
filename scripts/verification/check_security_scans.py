#!/usr/bin/env python3
"""Run scans without publishing scanner output, which may contain secrets."""
import hashlib
import json
import os
import re
import subprocess
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Entries require kind, SHA-256 fingerprint, ISO expiry and a review reason.
EXCEPTIONS = [
    {'kind': 'secret', 'fingerprint': '8420bf75e841235bd50d31b2eb719c5abf202d27479e640dfbd1568b556d2c76', 'expires': '2027-03-31', 'reason': 'T11 recovery contract prose, not a credential.'},
    {'kind': 'secret', 'fingerprint': '60eb214d247ec020f17d042e835b5a4a9e43e19767e5ab6cf0305c7b36b32568', 'expires': '2027-03-31', 'reason': 'T1 SDK evidence artifact SHA-256 digest, not a token.'},
    {'kind': 'secret', 'fingerprint': '2dda4201f5d8f796796d110b44917f5b0d422fe827d705159cf745cb4b73e3b9', 'expires': '2027-03-31', 'reason': 'Configuration unit test sentinel, not a credential.'},
    {'kind': 'secret', 'fingerprint': 'b03a25bd953d00d2afcd719004b261ed5a9c71d2e05e7c480bd43f0221007ef8', 'expires': '2027-03-31', 'reason': 'Configuration verification fixture marker, not a credential.'},
]
RULES = '''rules:
  - id: dynamic-code-evaluation
    languages: [javascript, typescript]
    message: Dynamic code evaluation
    severity: ERROR
    patterns:
      - pattern-either:
          - pattern: eval(...)
          - pattern: new Function(...)
  - id: shell-command-execution
    languages: [javascript, typescript]
    message: Shell command execution requires review
    severity: ERROR
    patterns:
      - pattern-either:
          - pattern: child_process.exec(...)
          - pattern: child_process.execSync(...)
          - patterns:
              - pattern-either:
                  - pattern: $EXEC(...)
                  - pattern: $CP.$EXEC(...)
              - metavariable-regex:
                  metavariable: $EXEC
                  regex: ^(exec|execSync)$
              - pattern-either:
                  - pattern-inside: |
                      import { ..., $EXEC, ... } from "node:child_process";
                      ...
                  - pattern-inside: |
                      import * as $CP from "node:child_process";
                      ...
          - patterns:
              - pattern: $ALIAS(...)
              - pattern-either:
                  - pattern-inside: |
                      import { ..., exec as $ALIAS, ... } from "node:child_process";
                      ...
                  - pattern-inside: |
                      import { ..., execSync as $ALIAS, ... } from "node:child_process";
                      ...
'''


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def findings(kind, output, status):
    finding_status = 10 if kind == 'secret' else 1
    if status not in (0, finding_status):
        raise ValueError('scanner failed')
    try:
        data = json.loads(output)
        if kind == 'secret':
            if not isinstance(data, list) or not all(isinstance(x, dict) for x in data):
                raise ValueError('invalid secret report')
            items = data
        elif kind == 'static':
            if not isinstance(data, dict) or not isinstance(data.get('results'), list) or data.get('errors') != []:
                raise ValueError('invalid static report')
            items = data['results']
            if not all(isinstance(x, dict) for x in items):
                raise ValueError('invalid static finding')
        elif kind == 'audit':
            if not isinstance(data, dict) or not isinstance(data.get('vulnerabilities'), dict) or 'error' in data:
                raise ValueError('invalid audit report')
            items = [{'package': k, 'detail': v} for k, v in data['vulnerabilities'].items()]
        else:
            raise ValueError('unknown scanner')
        if (status == 0) != (len(items) == 0):
            raise ValueError('inconsistent scanner status')
        return [fingerprint(item) for item in items]
    except (TypeError, json.JSONDecodeError) as exc:
        raise ValueError('invalid report') from exc


def unexcepted(kind, found, exceptions, today):
    allowed = set()
    for entry in exceptions:
        if not isinstance(entry, dict) or set(entry) != {'kind', 'fingerprint', 'expires', 'reason'}:
            raise ValueError('invalid exception')
        if entry['kind'] not in ('secret', 'static', 'audit-root', 'audit-canvas', 'audit-database') or not isinstance(entry['fingerprint'], str) or not re.fullmatch('[0-9a-f]{64}', entry['fingerprint']) or not isinstance(entry['reason'], str) or not entry['reason'].strip():
            raise ValueError('invalid exception')
        try:
            expiry = date.fromisoformat(entry['expires'])
        except (ValueError, TypeError) as exc:
            raise ValueError('invalid expiry') from exc
        if expiry.isoformat() != entry['expires'] or expiry < today:
            raise ValueError('expired exception')
        key = (entry['kind'], entry['fingerprint'])
        if key in allowed:
            raise ValueError('duplicate exception')
        allowed.add(key)
    return [item for item in found if (kind, item) not in allowed]


def run_scan(kind, command, cwd, env=None):
    try:
        result = subprocess.run(command, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=600, check=False, env=env)
        remaining = unexcepted(kind, findings('audit' if kind.startswith('audit-') else kind, result.stdout, result.returncode), EXCEPTIONS, date.today())
        if remaining:
            print(f'{kind}: {len(remaining)} finding(s); redacted fingerprints:')
            for item in remaining:
                print(item)
            return False
        print(f'{kind}: passed')
        return True
    except (OSError, subprocess.SubprocessError, ValueError, UnicodeError):
        print(f'{kind}: scan or report validation failed (details redacted)')
        return False


def audit_environment(temp):
    # Ignore user, global and environment npm configuration, including NODE_ENV.
    env = {key: value for key, value in os.environ.items()
           if not key.lower().startswith('npm_config_') and key != 'NODE_ENV'}
    env['NPM_CONFIG_USERCONFIG'] = str(Path(temp) / 'user.npmrc')
    env['NPM_CONFIG_GLOBALCONFIG'] = str(Path(temp) / 'global.npmrc')
    return env


def has_semgrepignore(root):
    def fail(error):
        raise error
    for directory, dirs, files in os.walk(root, followlinks=False, onerror=fail):
        if Path(directory) == root:
            dirs[:] = [name for name in dirs if name != '.git']
        if '.semgrepignore' in files or '.semgrepignore' in dirs:
            return True
    return False


def main():
    with tempfile.TemporaryDirectory() as temp:
        temp = Path(temp)
        config = temp / 'rules.yml'
        config.write_text(RULES, encoding='utf-8')
        # Explicitly extend the version-pinned scanner's built-in profile.
        secret_config = temp / 'gitleaks.toml'
        secret_config.write_text('[extend]\nuseDefault = true\n', encoding='utf-8')
        # Gitleaks loads the source-root ignore file even with an explicit ignore path.
        secret_safe = not (ROOT / '.gitleaksignore').is_symlink() and not (ROOT / '.gitleaksignore').exists()
        if not secret_safe:
            print('secret: checkout ignore file is forbidden')
        audit_env = audit_environment(temp)
        audit_flags = ['--json', '--audit-level=low', '--registry=https://registry.npmjs.org/',
                       '--package-lock=true', '--include=dev', '--include=optional', '--include=peer']
        results = []
        if secret_safe:
            results.append(run_scan('secret', ['gitleaks', 'dir', '--no-banner', '--exit-code', '10',
                '--report-format', 'json', '--report-path', '-', '--config', str(secret_config),
                '--gitleaks-ignore-path', str(temp), '--ignore-gitleaks-allow', '.'], ROOT))
        else:
            results.append(False)
        try:
            static_safe = not has_semgrepignore(ROOT)
        except OSError:
            static_safe = False
        if static_safe:
            results.append(run_scan('static', ['semgrep', 'scan', '--config', str(config), '--json', '--error', '--metrics=off', '--disable-version-check', '--disable-nosem', '--no-rewrite-rule-ids', '--jobs', '2', '.'], ROOT))
        else:
            print('static: checkout ignore file is forbidden or cannot be checked')
            results.append(False)
        for kind, directory in [
            ('audit-root', ROOT),
            ('audit-canvas', ROOT / 'research-fixtures/canvas'),
            ('audit-database', ROOT / 'database'),
        ]:
            # Reject project settings rather than letting a checkout alter audit coverage.
            directories = (
                [ROOT] if directory == ROOT
                else [ROOT, directory] if directory.parent == ROOT
                else [ROOT, directory.parent, directory]
            )
            configs = [d / '.npmrc' for d in directories]
            # npm prefers shrinkwrap even with --package-lock=true.
            shrinkwrap = directory / 'npm-shrinkwrap.json'
            inputs = [directory / 'package.json', directory / 'package-lock.json']
            if any(d.is_symlink() for d in directories) or any(
                    p.is_symlink() or not p.is_file() for p in inputs):
                print(f'{kind}: local package.json and package-lock.json required')
                results.append(False)
            elif any(p.exists() or p.is_symlink() for p in configs):
                print(f'{kind}: project npm configuration is forbidden')
                results.append(False)
            elif shrinkwrap.exists() or shrinkwrap.is_symlink():
                print(f'{kind}: npm-shrinkwrap.json is forbidden')
                results.append(False)
            else:
                # cwd alone lets npm select an ancestor workspace's lockfile.
                command = ['npm', 'audit', '--prefix', str(directory), *audit_flags]
                results.append(run_scan(kind, command, directory, audit_env))
        return 0 if all(results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
