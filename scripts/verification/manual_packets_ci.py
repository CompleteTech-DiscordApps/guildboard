#!/usr/bin/env python3
"""Check the manual session CLI against the audited T12 roster.

This read-only check compares packet obligations at two packet sizes. It does
not create manual evidence or change release gate status.
"""
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys

try:
    from . import t12_manual_observations as manual
    from . import t12_regression_matrix as matrix
except ImportError:
    import t12_manual_observations as manual
    import t12_regression_matrix as matrix

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'scripts/verification/t12_manual_sessions.py'
PACKET_SIZES = (1, 7)
TIMEOUT_SECONDS = 30
FIELDS = ('id', 'environment', 'class', 'owner', 'issue', 'issueId', 'issueUrl',
          'method', 'source', 'environmentSource', 'status', 'limitation', 'gate')
PACKET_FIELDS = ('environment', 'class', 'owner', 'caseCount', 'rows', 'packet')


class CheckError(ValueError):
    """The CLI output failed the independent roster comparison."""


def _object_without_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CheckError(f'duplicate JSON key: {key}')
        result[key] = value
    return result


def decode(text):
    """Decode one strict JSON object tree, rejecting repeated object keys."""
    try:
        return json.loads(text, object_pairs_hook=_object_without_duplicates,
                          parse_constant=lambda value: (_ for _ in ()).throw(
                              CheckError(f'invalid JSON constant: {value}')))
    except (json.JSONDecodeError, TypeError) as error:
        raise CheckError(f'malformed JSON output: {error}') from error


def _accounting(rows):
    result = Counter()
    row_obligations = set()
    environment_obligations = set()
    for row in rows:
        if not isinstance(row, dict) or any(field not in row for field in FIELDS):
            raise CheckError('audited roster contains a malformed row')
        cases = row.get('cases')
        if not isinstance(cases, list) or not cases:
            raise CheckError('audited roster row has no case obligations')
        metadata = tuple(row[field] for field in FIELDS)
        row_obligations.add(metadata)
        environment_obligations.add((row['gate'], row['environment']))
        for case in cases:
            if not isinstance(case, str) or not case:
                raise CheckError('audited roster contains a malformed case')
            result[(metadata, case)] += 1
    if any(amount != 1 for amount in result.values()):
        raise CheckError('audited roster contains duplicate obligations')
    return row_obligations, environment_obligations, result


def _packet_obligations(document, gate, maximum):
    if not isinstance(document, dict) or set(document) != {'gate', 'maxCases', 'reconciled', 'packets'}:
        raise CheckError('CLI output has an unexpected top-level shape')
    if document['gate'] != gate or document['maxCases'] != maximum or document['reconciled'] is not True:
        raise CheckError('CLI output does not match the requested gate and packet size')
    packets = document['packets']
    if not isinstance(packets, list):
        raise CheckError('CLI packets must be a list')
    result = Counter()
    for packet in packets:
        if not isinstance(packet, dict) or set(packet) != set(PACKET_FIELDS):
            raise CheckError('CLI output contains a malformed packet')
        if not all(isinstance(packet[key], str) and packet[key]
                   for key in ('environment', 'class', 'owner')):
            raise CheckError('CLI packet grouping metadata is malformed')
        if (isinstance(packet['caseCount'], bool) or not isinstance(packet['caseCount'], int)
                or packet['caseCount'] < 1 or packet['caseCount'] > maximum):
            raise CheckError('CLI packet caseCount is outside the requested bound')
        if isinstance(packet['packet'], bool) or not isinstance(packet['packet'], int) or packet['packet'] < 1:
            raise CheckError('CLI packet number is malformed')
        rows = packet['rows']
        if not isinstance(rows, list) or not rows:
            raise CheckError('CLI packet rows must be a nonempty list')
        case_count = 0
        for row in rows:
            if not isinstance(row, dict) or set(row) != {*FIELDS, 'cases'}:
                raise CheckError('CLI output contains a malformed row')
            if any(row[field] != packet[group] for field, group in
                   (('environment', 'environment'), ('class', 'class'), ('owner', 'owner'))):
                raise CheckError('CLI packet misgroups a row')
            cases = row['cases']
            if not isinstance(cases, list) or not cases:
                raise CheckError('CLI packet row has no cases')
            metadata = tuple(row[field] for field in FIELDS)
            for case in cases:
                if not isinstance(case, str) or not case:
                    raise CheckError('CLI packet contains a malformed case')
                result[(metadata, case)] += 1
                case_count += 1
        if case_count != packet['caseCount']:
            raise CheckError('CLI packet caseCount does not match its rows')
    return result


def compare(roster, document, gate, maximum):
    """Compare all parsed packet obligations with an independent roster count."""
    expected_rows, expected_environments, expected_cases = _accounting(roster)
    actual = _packet_obligations(document, gate, maximum)
    actual_rows = {metadata for metadata, _case in actual}
    actual_environments = {(metadata[FIELDS.index('gate')], metadata[FIELDS.index('environment')])
                           for metadata, _case in actual}
    if actual != expected_cases:
        missing = sum((expected_cases - actual).values())
        extra = sum((actual - expected_cases).values())
        raise CheckError(f'packet obligations differ from roster: {missing} missing, {extra} extra')
    if actual_rows != expected_rows or actual_environments != expected_environments:
        raise CheckError('packet row or environment accounting differs from roster')
    return {'rows': len(expected_rows), 'environments': len(expected_environments),
            'caseObligations': sum(expected_cases.values()), 'cases': actual}


def run_cli(gate, maximum, timeout=TIMEOUT_SECONDS):
    command = [sys.executable, str(CLI), '--gate', gate, '--max-cases', str(maximum)]
    try:
        completed = subprocess.run(command, cwd=ROOT, capture_output=True, text=True,
                                   timeout=timeout, check=False)
    except subprocess.TimeoutExpired as error:
        raise CheckError(f'manual session CLI exceeded {timeout}s') from error
    if completed.returncode != 0:
        detail = completed.stderr.strip() or f'exit status {completed.returncode}'
        raise CheckError(f'manual session CLI failed: {detail}')
    return decode(completed.stdout)


def audit_all():
    report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
    summaries = []
    for gate in matrix.GATES:
        roster = manual.roster(report, gate)
        prior_cases = None
        accounting = None
        for maximum in PACKET_SIZES:
            document = run_cli(gate, maximum)
            current = compare(roster, document, gate, maximum)
            if prior_cases is not None and current['cases'] != prior_cases:
                raise CheckError(f'{gate}: parsed packet contents changed with packet size')
            prior_cases = current['cases']
            accounting = current
        summaries.append({key: value for key, value in accounting.items() if key != 'cases'} | {'gate': gate})
    return summaries


def main():
    try:
        summaries = audit_all()
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f'Manual packet CI check failed: {error}', file=sys.stderr)
        return 1
    print(json.dumps({'evidence': 'synthetic roster conformance only', 'gates': summaries},
                     indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
