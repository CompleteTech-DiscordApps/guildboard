#!/usr/bin/env python3
"""Review changes between two saved t12_manual_observations JSON rosters.

    python3 -I -B scripts/verification/t12_manual_packet_drift.py prepared.json current.json --max-cases 12

Supply the same gate selection on both sides. Each finding identifies a printed
row by gate, id, environment and case. With the original --max-cases, each side
also gives the one-based packet within its gate/environment/class/owner group
and the one-based row in that packet. Without it, no print layout is assumed.

Each UTF-8 file can contain up to 256 KiB, with at most 4 MiB of row metadata
when repeated per case. Only changes to planning fields are shown. This tool
does not re-audit sources, assign reviewers or qualify evidence.
"""
import argparse
import json
from pathlib import Path
import sys

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.verification import t12_manual_sessions as sessions
from scripts.verification import t12_regression_matrix as matrix

MAX_BYTES = 256 * 1024
MAX_EXPANDED_BYTES = 4 * 1024 * 1024
ROW_KEY = ('gate', 'id', 'environment')
# Only these planning fields can reach the report alongside the case key.
DETAILS = ('class', 'environmentSource', 'issue', 'issueId', 'issueUrl', 'limitation', 'owner', 'source')


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _normalize(roster):
    """Reassemble disjoint fragments before reproducing the canonical print order."""
    if not isinstance(roster, list):
        raise ValueError('expected a manual roster array')
    rows = {}
    expanded = 0
    for row in roster:
        if not isinstance(row, dict) or any(field not in row for field in sessions.FIELDS):
            raise ValueError('incomplete manual roster row')
        if (row['method'] != 'manual' or row['gate'] not in matrix.GATES
                or row['status'] not in ('pending', 'blocked')
                or type(row['issue']) is not int or row['issue'] < 1
                or any(not _text(row[field]) for field in sessions.FIELDS if field != 'issue')):
            raise ValueError('invalid manual roster row')
        cases = row.get('cases')
        if not isinstance(cases, list) or not cases or not all(map(_text, cases)):
            raise ValueError('invalid manual case list')

        key = tuple(row[field] for field in ROW_KEY)
        fields = {field: row[field] for field in sessions.FIELDS}
        # Bound repeated row data even when one short file contains many cases.
        expanded += len(json.dumps(fields)) * len(cases)
        if expanded > MAX_EXPANDED_BYTES:
            raise ValueError('oversized expanded manual roster')
        original, seen = rows.setdefault(key, (fields, set()))
        if fields != original:
            raise ValueError('conflicting manual row fragments')
        for case in cases:
            if case in seen:
                raise ValueError('duplicate manual case')
            seen.add(case)
    return [{**fields, 'cases': sorted(cases)} for fields, cases in rows.values()]


def _packet_rows(rows, max_cases):
    if max_cases is None:
        for row in rows:
            yield row, {}
        return
    # The print CLI handles one gate at a time, including its packet numbering.
    for gate in matrix.GATES:
        selected = [row for row in rows if row['gate'] == gate]
        for packet in sessions.packets(selected, max_cases):
            for position, row in enumerate(packet['rows'], 1):
                yield row, {'packet': packet['packet'], 'row': position}


def _index(roster, max_cases):
    index = {}
    for row, location in _packet_rows(_normalize(roster), max_cases):
        key = tuple(row[field] for field in ROW_KEY)
        details = {field: row[field] for field in DETAILS}
        for case in row['cases']:
            index[(*key, case)] = {**details, **location}
    return index


def compare(prepared, current, *, max_cases=None):
    """Return ordered added, retired and changed cases, ignoring repagination.

    Source references identify instructions and environment definitions. The
    planned status and any observation annotations stay out of the comparison.
    """
    before = _index(prepared, max_cases)
    after = _index(current, max_cases)
    result = {'added': [], 'retired': [], 'changed': []}
    for key in sorted(before.keys() | after.keys()):
        item = dict(zip((*ROW_KEY, 'case'), key))
        if key not in before:
            result['added'].append({**item, 'current': after[key]})
        elif key not in after:
            result['retired'].append({**item, 'prepared': before[key]})
        else:
            changes = [field for field in DETAILS if before[key][field] != after[key][field]]
            if changes:
                result['changed'].append({**item, 'changedFields': changes,
                                          'prepared': before[key], 'current': after[key]})
    return result


def _invalid_constant(value):
    raise ValueError('invalid JSON constant')


def _load(path):
    with open(path, 'rb') as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError('oversized manual roster')
    return json.loads(data.decode('utf-8'), object_pairs_hook=matrix.unique_object,
                      parse_constant=_invalid_constant)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('prepared', help='roster used for printing')
    parser.add_argument('current', help='updated roster')
    parser.add_argument('--max-cases', type=int, help='original case limit per printed packet')
    args = parser.parse_args(argv)
    try:
        prepared = _load(args.prepared)
        current = _load(args.current)
    except (OSError, ValueError, RecursionError):
        print('Cannot read both rosters as bounded UTF-8 JSON', file=sys.stderr)
        return 1
    try:
        result = compare(prepared, current, max_cases=args.max_cases)
    except ValueError as error:
        print(f'Manual packet comparison failed ({error})', file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
