"""Compare two saved synthetic replay captures offline, without issuing receipts."""

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime
from pathlib import Path


class InvalidCapture(ValueError):
    pass


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InvalidCapture()
        result[key] = value
    return result


def _invalid_constant(_value):
    raise InvalidCapture()


def _read(path):
    try:
        with Path(path).open('rb') as stream:
            raw = stream.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise InvalidCapture()
        data = json.loads(raw.decode('utf-8'), object_pairs_hook=_object, parse_constant=_invalid_constant)
        _validate(data)
        return data
    except (OSError, UnicodeError, ValueError, TypeError, RecursionError, OverflowError):
        raise InvalidCapture() from None


def _record(value, fields):
    return isinstance(value, dict) and all(
        key in value and type(value[key]) is expected for key, expected in fields.items()
    )


def _validate_observations(observations):
    if 'accessibility' in observations:
        events = observations['accessibility']
        if not isinstance(events, list) or len(events) != 3 or any(
            not _record(event, {'key': str, 'focus': str, 'announcement': str}) for event in events
        ):
            raise InvalidCapture()
        if [event['key'] for event in events] != ['Tab', 'Enter', 'Escape']:
            raise InvalidCapture()
    if 'load' in observations:
        load = observations['load']
        fields = {'operation_limit': int, 'resource_limit_units': int,
                  'accepted_operations': int, 'stop_reason': str, 'samples': list}
        if not _record(load, fields):
            raise InvalidCapture()
        limit, accepted = load['operation_limit'], load['accepted_operations']
        samples = load['samples']
        if not 1 <= limit <= 16 or not 0 <= accepted <= limit:
            raise InvalidCapture()
        # The v1 workload offers four samples and ends at the first stop.
        if not 1 <= len(samples) <= 4 or any(
            not _record(sample, {'resource_units': int, 'outcome': str}) for sample in samples
        ):
            raise InvalidCapture()
        expected = ['accepted'] * accepted
        if accepted == 4:
            reason = 'fixture_exhausted'
        else:
            expected.append('stopped')
            reason = 'operation_limit' if accepted == limit else 'resource_limit'
        if [sample['outcome'] for sample in samples] != expected or load['stop_reason'] != reason:
            raise InvalidCapture()
    if 'vps' in observations:
        events = observations['vps']
        sequence = ('https-response', 'wss-upgrade', 'wss-idle', 'wss-idle', 'wss-reconnect')
        if not isinstance(events, list) or len(events) != len(sequence):
            raise InvalidCapture()
        for event, kind in zip(events, sequence):
            fields = {'elapsed_ticks': int, 'state': str} if kind == 'wss-idle' else {'status': int}
            if not _record(event, fields) or event.get('event') != kind:
                raise InvalidCapture()


def _validate(data):
    fields = {'version', 'issue', 'evidenceClass', 'externalAcceptance', 'executionState',
              'diagnostic', 'environment', 'executedAt', 'limitations', 'observations', 'observationsSha256'}
    if not isinstance(data, dict) or set(data) != fields:
        raise InvalidCapture()
    if type(data['version']) is not int or data['version'] != 1 or type(data['issue']) is not int or data['issue'] != 413 or data['evidenceClass'] != 'fixture':
        raise InvalidCapture()
    if data['externalAcceptance'] != dict.fromkeys(('accessibility', 'load', 'vps'), 'pending'):
        raise InvalidCapture()
    states = {
        'completed': (None, {'accessibility', 'load', 'vps'}),
        'interrupted': ('synthetic_interruption', {'accessibility'}),
        'prerequisite_unavailable': ('synthetic_fixture', set()),
    }
    state, diagnostic, observations = data['executionState'], data['diagnostic'], data['observations']
    if not isinstance(state, str) or not isinstance(observations, dict):
        raise InvalidCapture()
    if state == 'invalid_configuration':
        if diagnostic not in ('operation_limit', 'fixture_available', 'interrupt_after_accessibility') or observations:
            raise InvalidCapture()
    elif state not in states or diagnostic != states[state][0] or set(observations) != states[state][1]:
        raise InvalidCapture()
    _validate_observations(observations)
    environment = data['environment']
    if not isinstance(environment, dict) or set(environment) != {'python', 'system', 'machine'} or any(not isinstance(v, str) or not v for v in environment.values()):
        raise InvalidCapture()
    if not isinstance(data['limitations'], str) or not data['limitations']:
        raise InvalidCapture()
    timestamp = data['executedAt']
    # The v1 producer writes UTC to whole seconds. fromisoformat accepts other forms.
    if not isinstance(timestamp, str) or not re.fullmatch(
        r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z', timestamp
    ):
        raise InvalidCapture()
    datetime.fromisoformat(timestamp)  # Check calendar and clock ranges.
    encoded = json.dumps(observations, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode('ascii')
    recorded = data['observationsSha256']
    if not isinstance(recorded, str) or not re.fullmatch(r'[0-9a-f]{64}', recorded) or hashlib.sha256(encoded).hexdigest() != recorded:
        raise InvalidCapture()


class Parser(argparse.ArgumentParser):
    def error(self, message):
        super().error('invalid command arguments')


def main(argv=None):
    parser = Parser(description=__doc__, epilog='Exit codes: 0 identical completed; 1 changed trace; 2 invalid input; 3 identical incomplete (interrupted, unavailable or invalid configuration). Environment and timestamps do not determine trace equality.', allow_abbrev=False)
    parser.add_argument('first', help='first saved capture')
    parser.add_argument('second', help='second saved capture')
    args = parser.parse_args(argv)
    try:
        first, second = _read(args.first), _read(args.second)
    except InvalidCapture:
        print('invalid capture', file=sys.stderr)
        return 2
    observations_changed = first['observationsSha256'] != second['observationsSha256']
    state_changed = first['executionState'] != second['executionState']
    diagnostic_changed = first['diagnostic'] != second['diagnostic']
    changed = observations_changed or state_changed or diagnostic_changed
    if changed:
        result, code = 'changed', 1
    elif first['executionState'] == 'completed':
        result, code = 'identical_completed', 0
    else:
        result, code = 'identical_incomplete', 3
    print(json.dumps({'result': result, 'environmentChanged': first['environment'] != second['environment'],
                      'observationsChanged': observations_changed, 'executionStateChanged': state_changed,
                      'diagnosticChanged': diagnostic_changed}, sort_keys=True))
    return code


if __name__ == '__main__':
    raise SystemExit(main())
