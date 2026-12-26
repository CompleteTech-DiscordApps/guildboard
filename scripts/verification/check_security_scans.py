#!/usr/bin/env python3
"""Run scans without publishing scanner output, which may contain secrets."""
import hashlib
import json
import re
import subprocess
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Entries require kind, SHA-256 fingerprint, ISO expiry and a review reason.
EXCEPTIONS = []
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
        if entry['kind'] not in ('secret', 'static', 'audit-root', 'audit-canvas') or not isinstance(entry['fingerprint'], str) or not re.fullmatch('[0-9a-f]{64}', entry['fingerprint']) or not isinstance(entry['reason'], str) or not entry['reason'].strip():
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


def run_scan(kind, command, cwd):
    try:
        result = subprocess.run(command, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=600, check=False)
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


def main():
    with tempfile.TemporaryDirectory() as temp:
        config = Path(temp) / 'rules.yml'
        config.write_text(RULES, encoding='utf-8')
        commands = [
            ('secret', ['gitleaks', 'dir', '--no-banner', '--exit-code', '10', '--report-format', 'json', '--report-path', '-', '.'], ROOT),
            ('static', ['semgrep', 'scan', '--config', str(config), '--json', '--error', '--metrics=off', '--disable-version-check', '--jobs', '2', '.'], ROOT),
            ('audit-root', ['npm', 'audit', '--json', '--audit-level=low'], ROOT),
            ('audit-canvas', ['npm', 'audit', '--json', '--audit-level=low'], ROOT / 'research-fixtures/canvas'),
        ]
        return 0 if all([run_scan(*command) for command in commands]) else 1


if __name__ == '__main__':
    raise SystemExit(main())
