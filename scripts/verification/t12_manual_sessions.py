#!/usr/bin/env python3
"""Build printable offline work packets from the audited manual roster.

From the repository root, run:
    python3 -B scripts/verification/t12_manual_sessions.py --gate GB-T13.G1 --max-cases 12

Packets are planning aids only. They preserve source obligations and do not
allocate people, combine receipts, or record execution outcomes.
"""
import argparse
import json
import sys

try:
    from . import t12_manual_observations as manual
    from . import t12_regression_matrix as matrix
except ImportError:
    import t12_manual_observations as manual
    import t12_regression_matrix as matrix

FIELDS = ('id', 'environment', 'class', 'owner', 'issue', 'issueId', 'issueUrl',
          'method', 'source', 'environmentSource', 'status', 'limitation', 'gate')
GROUP_FIELDS = ('environment', 'class', 'owner')


def _identity(row):
    return row['gate'], row['id'], row['environment']


def _validate_rows(rows):
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or any(field not in row for field in FIELDS) or 'cases' not in row:
            raise ValueError('invalid manual roster row')
        if not isinstance(row['cases'], list) or not row['cases']:
            raise ValueError('manual roster rows must have cases')
        if any(not isinstance(case, str) or not case for case in row['cases']):
            raise ValueError('invalid case reference')
        identity = _identity(row)
        if identity in seen:
            raise ValueError(f'duplicate manual row identity: {identity}')
        seen.add(identity)
        if len(row['cases']) != len(set(row['cases'])):
            raise ValueError(f'duplicate case reference: {identity}')


def packets(rows, maximum):
    """Return deterministic packets whose total case count never exceeds maximum."""
    if isinstance(maximum, bool) or not isinstance(maximum, int) or maximum < 1:
        raise ValueError('max cases must be a positive integer')
    _validate_rows(rows)
    groups = {}
    for row in rows:
        key = tuple(row[field] for field in GROUP_FIELDS)
        groups.setdefault(key, []).append(row)

    result = []
    for group in sorted(groups):
        current_rows = []
        used = 0

        def flush():
            nonlocal current_rows, used
            if current_rows:
                result.append({'environment': group[0], 'class': group[1], 'owner': group[2],
                               'caseCount': used, 'rows': current_rows})
                current_rows, used = [], 0

        ordered = sorted(groups[group], key=lambda row: (row['gate'], row['id'], row['environment']))
        for row in ordered:
            offset = 0
            while offset < len(row['cases']):
                available = maximum - used
                if available == 0:
                    flush()
                    available = maximum
                amount = min(available, len(row['cases']) - offset)
                fragment = {field: row[field] for field in FIELDS}
                fragment['cases'] = row['cases'][offset:offset + amount]
                current_rows.append(fragment)
                used += amount
                offset += amount
                if used == maximum:
                    flush()
        flush()

    # Number packets within each explicit grouping, for stable print labels.
    counters = {}
    for packet in result:
        key = tuple(packet[field] for field in GROUP_FIELDS)
        counters[key] = counters.get(key, 0) + 1
        packet['packet'] = counters[key]
    return result


def _obligations(rows):
    obligations = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or any(field not in row for field in FIELDS) or 'cases' not in row:
            return None
        identity = _identity(row)
        metadata = tuple(row[field] for field in FIELDS)
        for case in row['cases']:
            obligation = (identity, metadata, case)
            if obligation in seen:
                return None
            seen.add(obligation)
            obligations.append(obligation)
    return sorted(obligations)


def reconcile(rows, packet_list, maximum):
    """Check that flattening packets recovers each original row/case exactly once."""
    if isinstance(maximum, bool) or not isinstance(maximum, int) or maximum < 1:
        return False
    try:
        _validate_rows(rows)
    except (TypeError, ValueError, KeyError):
        return False
    if not isinstance(packet_list, list):
        return False
    flattened = []
    for packet in packet_list:
        if not isinstance(packet, dict) or not isinstance(packet.get('rows'), list):
            return False
        packet_rows = packet['rows']
        if sum(len(row.get('cases', [])) for row in packet_rows if isinstance(row, dict)) > maximum:
            return False
        for row in packet_rows:
            if not isinstance(row, dict) or any(field not in row for field in FIELDS) or 'cases' not in row:
                return False
            if any(row[field] != packet.get(field) for field in GROUP_FIELDS):
                return False
            flattened.append(row)
    original_obligations = _obligations(rows)
    packet_obligations = _obligations(flattened)
    return original_obligations is not None and packet_obligations == original_obligations


def build(report, gate, maximum):
    rows = manual.roster(report, gate)
    result = packets(rows, maximum)
    if not reconcile(rows, result, maximum):
        raise ValueError('packet reconciliation failed')
    return {'gate': gate, 'maxCases': maximum, 'reconciled': True, 'packets': result}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gate', choices=matrix.GATES, required=True,
                        help='exact release gate')
    parser.add_argument('--max-cases', type=int, required=True,
                        help='positive maximum case references per packet')
    options = parser.parse_args(argv)
    if options.max_cases < 1:
        parser.error('--max-cases must be positive')
    try:
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        result = build(report, options.gate, options.max_cases)
        print(json.dumps(result, indent=2, sort_keys=True))
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f'Invalid regression matrix: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
