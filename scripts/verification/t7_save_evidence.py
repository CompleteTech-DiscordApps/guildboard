"""Validate the recorded ordering of T7 synthetic save observations."""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EVIDENCE = ROOT / 'docs/research/t7-browser-evidence.json'
INITIAL_EVIDENCE = ROOT / 'docs/research/t7-browser-initial-evidence.json'

CASES = (
    'keyboard queues change without accepting content',
    'pending status is semantic and does not steal focus',
    'revoke preserves pending draft and blocks local acceptance',
    'reconnect does not optimistically restore writer',
    'rejection leaves accepted content unchanged and draft available',
    'explicit fixture receipt alone promotes queued text and position',
)


def _validate_run(label, run, *, current):
    errors = []
    if not isinstance(run, dict):
        return [f'{label}: missing or invalid run'], False
    checks = run.get('checks')
    if not isinstance(checks, list):
        return [f'{label}: missing or invalid checks'], False

    named = [item for item in checks if isinstance(item, dict) and item.get('name') in CASES]
    if not named and not current:
        return errors, False

    positions = {}
    for name in CASES:
        observations = [item for item in named if item.get('name') == name]
        positions[name] = observations
        if len(observations) == 0:
            errors.append(f'{label}: missing required case: {name}')
        elif len(observations) != 1:
            errors.append(f'{label}: duplicate required case: {name}')
        elif observations[0].get('result') != 'pass':
            errors.append(f'{label}: required case is not passing: {name}')

    if all(len(positions[name]) == 1 and positions[name][0].get('result') == 'pass'
           for name in CASES):
        ordered_positions = [checks.index(positions[name][0]) for name in CASES]
        if ordered_positions != sorted(ordered_positions):
            errors.append(f'{label}: required cases are out of order')
    return errors, bool(named)


def validate(evidence, initial_evidence=None):
    """Return run-local issues and coverage counts without mutating evidence."""
    if not isinstance(evidence, dict):
        return ['expected a current evidence object'], {
            'current_runs': 0, 'historical_without_scenario': 0}

    errors = []
    current_runs = 0
    current = evidence.get('browser_result')
    run_errors, _ = _validate_run('browser_result', current, current=True)
    errors.extend(run_errors)
    current_runs += 1

    campaigns = evidence.get('campaign_verifications')
    found_fallback = False
    if isinstance(campaigns, list):
        for index, campaign in enumerate(campaigns):
            if not isinstance(campaign, dict) or 'local_browser_fallback' not in campaign:
                continue
            found_fallback = True
            label = f'campaign_verifications[{index}].local_browser_fallback'
            run_errors, _ = _validate_run(label, campaign['local_browser_fallback'], current=True)
            errors.extend(run_errors)
            current_runs += 1
    if not found_fallback:
        errors.append('campaign_verifications: missing local browser fallback run')

    historical_without_scenario = 0
    if initial_evidence is not None:
        if not isinstance(initial_evidence, dict):
            errors.append('initial capture: expected an evidence object')
        else:
            checks = initial_evidence.get('checks')
            if isinstance(checks, list):
                historical = initial_evidence
            else:
                # The initial capture recorded a failed preflight and has no
                # browser_result envelope or browser check array.
                historical = {'checks': []}
            historical_errors, present = _validate_run('initial capture', historical, current=False)
            errors.extend(historical_errors)
            if not present:
                historical_without_scenario = 1

    return errors, {
        'current_runs': current_runs,
        'historical_without_scenario': historical_without_scenario,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', nargs='?', type=Path, default=EVIDENCE)
    parser.add_argument('initial_evidence', nargs='?', type=Path, default=INITIAL_EVIDENCE)
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding='utf-8') as source:
            evidence = json.load(source)
        with args.initial_evidence.open(encoding='utf-8') as source:
            initial = json.load(source)
        errors, coverage = validate(evidence, initial)
    except (OSError, ValueError) as exc:
        errors = [f'Cannot read evidence input: {exc}']
        coverage = {'current_runs': 0, 'historical_without_scenario': 0}

    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    print('Recorded save-case coverage: '
          f"{coverage['current_runs']} current runs follow all six required cases in order; "
          f"{coverage['historical_without_scenario']} older capture lacks the scenario. "
          'This does not establish persistence or runtime behavior.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
