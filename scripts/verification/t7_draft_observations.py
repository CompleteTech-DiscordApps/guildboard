"""Check the recorded T7 draft-selection observations, without running a browser."""

import argparse
import json
import sys
from pathlib import Path

EVIDENCE = Path(__file__).resolve().parents[2] / 'docs/research/t7-browser-evidence.json'
CASE = 'correcting input clears stale error without claiming acceptance'
STATUS = 'Local draft changed; not queued or accepted.'
ALERT = 'Enter nonblank text and whole-number positions from 0 to 1000.'
# Values follow the actions in t7-browser-checks.js and note-a in the prototype.
STAGES = {
    'initialInvalidDraft': ('note-b', 'Accessible next action', '1001', '160', 'object-x', False, ALERT),
    'validSelection': ('note-a', 'Agree on the board goal.', '40', '80', 'object-text', True, ''),
    'returnedInvalidDraft': ('note-b', 'Accessible next action', '1001', '160', 'object-text', False, ALERT),
    'correctedDraft': ('note-b', 'Accessible next action', '123', '160', 'object-x', True, ''),
}
FLAGS = ('selectionMatches', 'fieldsMatch', 'focusMatches', 'acceptedUnchanged',
         'revisionUnchanged', 'pendingUnchanged', 'statusUnchanged')
EXTRA_FLAGS = {'validSelection': ('clearsUnrelatedStaleAlert',),
               'correctedDraft': ('clearsAlert', 'notQueuedOrAccepted')}


def validate_run(label, run):
    errors = []
    if not isinstance(run, dict):
        return [f'{label}: missing or invalid run']
    checks = run.get('checks')
    if not isinstance(checks, list):
        return [f'{label}: missing or invalid checks']
    cases = [check for check in checks if isinstance(check, dict) and check.get('name') == CASE]
    if len(cases) != 1:
        errors.append(f'{label}: {"missing" if not cases else "duplicate"} case {CASE}')
    for case in cases:
        if case.get('result') != 'pass':
            errors.append(f'{label}: case result is not pass')
        details = case.get('details')
        if not isinstance(details, dict):
            errors.append(f'{label}: missing or invalid case details')
            continue
        for stage, (selected, text, x, y, focus, valid, alert) in STAGES.items():
            location = f'{label}.{stage}'
            phase = details.get(stage)
            if not isinstance(phase, dict):
                errors.append(f'{location}: missing or invalid stage')
                continue
            expected = {'selected': [selected], 'focus': focus, 'formValid': valid,
                        'alert': alert, 'status': STATUS}
            for key, value in expected.items():
                observed = phase.get(key)
                if type(observed) is not type(value) or observed != value:
                    errors.append(f'{location}.{key}: observation does not match fixture')
            fields = phase.get('fields')
            if not isinstance(fields, dict):
                errors.append(f'{location}.fields: missing or invalid fields')
            else:
                if fields.keys() != {'text', 'x', 'y'}:
                    errors.append(f'{location}.fields: expected exactly text, x and y')
                for key, value in {'text': text, 'x': x, 'y': y}.items():
                    if fields.get(key) != value or type(fields.get(key)) is not str:
                        errors.append(f'{location}.fields.{key}: observation does not match fixture')
            for key in FLAGS + EXTRA_FLAGS.get(stage, ()):
                if type(phase.get(key)) is not bool:
                    errors.append(f'{location}.{key}: expected boolean')
                elif phase[key] is not True:
                    errors.append(f'{location}.{key}: expected true')
    return errors


def validate(evidence):
    """Return problems in each recorded run; never modify the evidence."""
    if not isinstance(evidence, dict):
        return ['expected an evidence object']
    errors = validate_run('browser_result', evidence.get('browser_result'))
    campaigns = evidence.get('campaign_verifications')
    found = False
    if isinstance(campaigns, list):
        for index, campaign in enumerate(campaigns):
            if isinstance(campaign, dict) and 'local_browser_fallback' in campaign:
                found = True
                errors.extend(validate_run(f'campaign_verifications[{index}].local_browser_fallback',
                                           campaign['local_browser_fallback']))
    if not found:
        errors.append('campaign_verifications: missing local_browser_fallback')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence', nargs='?', type=Path, default=EVIDENCE)
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding='utf-8') as source:
            errors = validate(json.load(source))
    except (OSError, ValueError) as exc:
        errors = [f'Cannot read evidence: {exc}']
    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    print('Recorded draft observations are consistent with the fixture; acceptance remains pending.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
