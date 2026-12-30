import contextlib
import copy
import io
import json
import unittest
from unittest.mock import patch

from scripts.verification import t12_manual_observations as manual
from scripts.verification import t12_regression_matrix as matrix


class ManualObservationsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))

    def test_roster_matches_audit_for_each_gate_and_all(self):
        all_entries = []
        for gate in matrix.GATES:
            entries = manual.roster(self.report, gate)
            expected = [row for row in self.report['rows'] if row['method'] == 'manual' and gate in row['gates']]
            self.assertEqual(len(entries), len(expected))
            by_key = {(entry['id'], entry['environment']): entry for entry in entries}
            self.assertEqual(set(by_key), {(row['id'], row['environment']) for row in expected})
            for row in expected:
                entry = by_key[row['id'], row['environment']]
                for field in ('id', 'environment', 'class', 'owner', 'issue', 'issueId', 'issueUrl',
                              'method', 'source', 'environmentSource', 'status', 'limitation'):
                    self.assertEqual(entry[field], row[field])
                self.assertEqual(entry['gate'], gate)
                self.assertEqual(entry['cases'], sorted(row['casesByGate'][gate]))
            all_entries.extend(entries)
        self.assertEqual(manual.roster(self.report, 'all'), sorted(all_entries, key=lambda e: (e['gate'], e['id'], e['environment'])))
        self.assertTrue(any(row['id'].startswith('accessibility-') for row in all_entries))
        self.assertTrue(any(row['environment'] == 'review' for row in all_entries))

    def test_order_and_case_order_do_not_affect_output(self):
        shuffled = copy.deepcopy(self.report)
        shuffled['rows'].reverse()
        for row in shuffled['rows']:
            for cases in row['casesByGate'].values():
                cases.reverse()
        self.assertEqual(manual.roster(shuffled, 'all'), manual.roster(self.report, 'all'))

    def test_repeated_issue_and_different_gate_cases_remain_distinct(self):
        report = copy.deepcopy(self.report)
        row = next(r for r in report['rows'] if r['method'] == 'manual' and len(r['gates']) > 1)
        gates = row['gates'][:2]
        row['casesByGate'][gates[0]] = ['case-a']
        row['casesByGate'][gates[1]] = ['case-b']
        entries = manual.roster(report, 'all')
        matching = [e for e in entries if e['id'] == row['id'] and e['environment'] == row['environment']]
        self.assertEqual({e['gate']: e['cases'] for e in matching}, {gates[0]: ['case-a'], gates[1]: ['case-b']})
        accessibility = [e for e in entries if e['id'].startswith('accessibility-')]
        self.assertGreater(len(accessibility), len({e['issue'] for e in accessibility}))
        self.assertGreater(len({e['environment'] for e in accessibility}), 1)

    def test_invalid_filter_and_audit_failure_emit_no_partial_stdout(self):
        for args in (['--gate', 'G1'], ['--gate', 'GB-T13.G4']):
            output = io.StringIO()
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                manual.main(args)
            self.assertEqual(output.getvalue(), '')
        output, errors = io.StringIO(), io.StringIO()
        with patch.object(manual.matrix, 'audit', side_effect=ValueError('bad matrix')), contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            self.assertEqual(manual.main([]), 1)
        self.assertEqual(output.getvalue(), '')
        self.assertIn('bad matrix', errors.getvalue())

    def test_cli_json(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(manual.main(['--gate', matrix.G1]), 0)
        self.assertEqual(json.loads(output.getvalue()), manual.roster(self.report, matrix.G1))


if __name__ == '__main__':
    unittest.main()
