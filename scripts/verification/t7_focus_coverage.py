"""Report recorded T7 focus observations without executing a browser.

Run from any directory: python3 scripts/verification/t7_focus_coverage.py [evidence.json]
The default is the retained T7 evidence. JSON output keeps runs separate. Exit 0
means every named scenario has exactly one recorded pass in each run; 1 means
missing, failed, duplicate or malformed observations; 2 means input cannot be
read or parsed. Names alone do not prove current execution or acceptance.
"""

import argparse
import json
import sys
from pathlib import Path

EVIDENCE = Path(__file__).resolve().parents[2] / 'docs/research/t7-browser-evidence.json'
# Exact names from tests/research/t7-browser-checks.js, including later changes.
SCENARIOS = (
    'keyboard skip link is first focus stop',
    'skip link moves focus to object heading',
    'dialog moves focus inside',
    'dialog keeps Tab inside',
    'Escape closes dialog and restores trigger focus',
    'named object selection focuses labeled text field',
    'pending status is semantic and does not steal focus',
    'asynchronous revoke moves focus to permission explanation',
    'asynchronous revoke moves focused receipt control to permission',
    'keyboard receipt moves focus to fixture heading when action becomes unavailable',
    'keyboard rejection moves focus to fixture heading when action becomes unavailable',
    'asynchronous receipt retains focused object identity after list rebuild',
    'asynchronous receipt moves focused rejection control to fixture heading',
)


def inspect_run(run):
    result = {'passed': [], 'failed': [], 'missing': [], 'duplicates': [], 'errors': []}
    if not isinstance(run, dict) or not isinstance(run.get('checks'), list):
        result['errors'].append('missing or invalid run or checks')
        result['missing'] = list(SCENARIOS)
        return result
    observations = {name: [] for name in SCENARIOS}
    for index, check in enumerate(run['checks']):
        if isinstance(check, dict) and isinstance(check.get('name'), str) and check['name'] in observations:
            observations[check['name']].append(check.get('result'))
        if not isinstance(check, dict) or not isinstance(check.get('name'), str) or check.get('result') not in ('pass', 'fail'):
            result['errors'].append(f'invalid check at index {index}')
            continue
    for name, values in observations.items():
        if not values or (len(values) == 1 and values[0] not in ('pass', 'fail')):
            result['missing'].append(name)
        elif len(values) > 1:
            result['duplicates'].append(name)
        elif values[0] == 'pass':
            result['passed'].append(name)
        else:
            result['failed'].append(name)
    return result


def report(evidence):
    """Compare each run independently; do not mutate the supplied evidence."""
    if not isinstance(evidence, dict):
        return {'evidence': inspect_run(None)}
    runs = {'browser_result': inspect_run(evidence.get('browser_result'))}
    campaigns = evidence.get('campaign_verifications')
    found = False
    if isinstance(campaigns, list):
        for index, campaign in enumerate(campaigns):
            if not isinstance(campaign, dict):
                runs[f'campaign_verifications[{index}]'] = inspect_run(None)
            elif 'local_browser_fallback' in campaign:
                found = True
                runs[f'campaign_verifications[{index}].local_browser_fallback'] = inspect_run(campaign['local_browser_fallback'])
    if not found:
        runs['local_browser_fallback'] = inspect_run(None)
    return runs


def reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate object key: {key}')
        result[key] = value
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', nargs='?', type=Path, default=EVIDENCE)
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding='utf-8') as source:
            runs = report(json.load(source, object_pairs_hook=reject_duplicate_keys))
    except (OSError, ValueError) as exc:
        print(f'Cannot read evidence: {exc}', file=sys.stderr)
        return 2
    print(json.dumps({'notice': 'Recorded names and results only; no current execution or acceptance is established.', 'runs': runs}, indent=2))
    return int(any(run[key] for run in runs.values() for key in ('failed', 'missing', 'duplicates', 'errors')))


if __name__ == '__main__':
    sys.exit(main())
