"""Report attribution of recorded T7 fixture runs, without rerunning them."""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
SCREENSHOT = ROOT / 'docs/research/t7-fixture.png'
KIND = 'local-headless-browser-fixture-only'
LIMITATIONS = frozenset((
    'No real Discord iframe/client',
    'No screen reader or human review',
    'No Excalidraw integration',
    'Local state simulations, no server authorization/durability',
    'Viewport/input emulation is not hardware acceptance',
))
CAMPAIGN_LIMIT = ('System-browser fallback is separate from the unavailable original Docker harness; '
                  'no real Discord, AT, touch/stylus, human usability or server authorization/durability acceptance.')


def obj(value, label):
    if not isinstance(value, dict):
        raise ValueError(f'{label}: expected object')
    return value


def string(record, key, label):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f'{label}: missing or invalid {key}')
    return value


def expect(record, key, value, label):
    if record.get(key) != value:
        raise ValueError(f'{label}: inconsistent {key}')


def fixture(record, label):
    expect(record, 'evidence_kind', KIND, label)
    expect(record, 'result', 'pass', label)
    string(record, 'browser', label)
    limits = record.get('limitations')
    if not isinstance(limits, list) or any(not isinstance(v, str) for v in limits) or not LIMITATIONS.issubset(limits):
        raise ValueError(f'{label}: missing fixture limitations')


def report(evidence, screenshot):
    evidence = obj(evidence, 'evidence')
    historical = obj(evidence.get('browser_result'), 'browser_result')
    fixture(historical, 'browser_result')
    expect(evidence, 'result', historical['result'], 'historical')
    digest = string(evidence, 'screenshot_sha256', 'historical')
    if not re.fullmatch(r'[0-9a-f]{64}', digest) or hashlib.sha256(screenshot.read_bytes()).hexdigest() != digest:
        raise ValueError('historical screenshot SHA-256 mismatch')
    campaigns = evidence.get('campaign_verifications')
    if not isinstance(campaigns, list) or not campaigns:
        raise ValueError('campaign_verifications: expected nonempty list')
    lines = [f"historical: {historical['result']}; browser {historical['browser']}; "
             f"environment {string(evidence, 'context', 'historical')}; "
             f"image {string(evidence, 'image', 'historical')}; "
             f"observed {string(evidence, 'observed_at_utc', 'historical')}; tested revision not recorded",
             f'historical screenshot SHA-256 verified: {digest}',
             'historical limitations: ' + '; '.join(historical['limitations']),
             'historical sandbox: ' + string(evidence, 'browser_sandbox', 'historical')]
    for i, campaign in enumerate(campaigns):
        label = f'campaign[{i}]'
        campaign = obj(campaign, label)
        docker = obj(campaign.get('docker_harness'), label + '.docker_harness')
        fallback = obj(campaign.get('local_browser_fallback'), label + '.local_browser_fallback')
        expect(docker, 'result', 'blocked-or-failed', label + '.docker_harness')
        fixture(fallback, label + '.local_browser_fallback')
        revision = string(docker, 'tested_head', label + '.docker_harness')
        if not re.fullmatch(r'[0-9a-f]{40}', revision) or fallback.get('tested_head') != revision:
            raise ValueError(f'{label}: tested revisions missing or disagree')
        if campaign.get('limitation') != CAMPAIGN_LIMIT:
            raise ValueError(f'{label}: missing campaign limitation')
        env = obj(docker.get('environment'), label + '.docker_harness.environment')
        lines.extend([
            f"{label} Docker attempt: {docker['result']}; tested revision {revision}; "
            f"environment {string(env, 'platform', label)}, Python {string(env, 'python', label)}; "
            f"context {string(docker, 'context', label)}; image {string(docker, 'image', label)}; "
            f"observed {string(docker, 'observed_at_utc', label)}; "
            f"error {string(docker, 'error_type', label)}: {string(docker, 'command_stderr', label).strip()}",
            f"{label} fallback: {fallback['result']}; tested revision {revision}; "
            f"browser {fallback['browser']}; environment {string(fallback, 'environment', label)}; "
            f"observed {string(fallback, 'observed_at', label)}",
            f"{label} fallback limitations: " + '; '.join(fallback['limitations']),
            f"{label} limitation: {campaign['limitation']}",
        ])
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', nargs='?', type=Path, default=EVIDENCE)
    parser.add_argument('screenshot', nargs='?', type=Path, default=SCREENSHOT)
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding='utf-8') as source:
            output = report(json.load(source), args.screenshot)
    except (OSError, ValueError, UnicodeError) as exc:
        print(f'Attribution error: {exc}', file=sys.stderr)
        return 1
    print(output)
    return 0


if __name__ == '__main__':
    sys.exit(main())
