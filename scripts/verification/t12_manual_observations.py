#!/usr/bin/env python3
"""List planned manual observations from the audited regression matrix.

From the repository root, run:
    python3 -B scripts/verification/t12_manual_observations.py
    python3 -B scripts/verification/t12_manual_observations.py --gate GB-T13.G1

The default is all gates; --gate also accepts GB-T13.G2, GB-T13.G3 or
all. Each entry is one row in one gate. The list is a plan, not evidence
of execution or release approval.
"""
import argparse
import json
import sys

try:
    from . import t12_regression_matrix as matrix
except ImportError:
    import t12_regression_matrix as matrix


def roster(report, gate):
    """Return deterministic manual row/gate entries from an audited report."""
    if gate != 'all' and gate not in matrix.GATES:
        raise ValueError(f'invalid gate: {gate}')
    fields = ('id', 'environment', 'class', 'owner', 'issue', 'issueId', 'issueUrl',
              'method', 'source', 'environmentSource', 'status', 'limitation')
    entries = []
    for row in report['rows']:
        if row['method'] != 'manual':
            continue
        for selected in row['gates']:
            if gate == 'all' or selected == gate:
                entries.append({**{field: row[field] for field in fields}, 'gate': selected,
                                'cases': sorted(row['casesByGate'][selected])})
    return sorted(entries, key=lambda entry: (entry['gate'], entry['id'], entry['environment']))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gate', choices=('all', *matrix.GATES), default='all',
                        help='exact release gate, or all (default)')
    options = parser.parse_args(argv)
    try:
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        result = roster(report, options.gate)
        output = json.dumps(result, indent=2, sort_keys=True)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f'Invalid regression matrix: {error}', file=sys.stderr)
        return 1
    print(output)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
