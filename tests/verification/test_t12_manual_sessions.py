import copy
import contextlib
import io
import json
import unittest
from unittest.mock import patch

from scripts.verification import t12_manual_observations as manual
from scripts.verification import t12_manual_sessions as sessions
from scripts.verification import t12_regression_matrix as matrix


def row(name, environment, cases, *, owner='Quality Engineering', klass='hosted_ci', gate=matrix.G1):
    return {
        'id': name, 'environment': environment, 'class': klass, 'owner': owner,
        'issue': 400, 'issueId': 'GB-T12.04.02.T1',
        'issueUrl': 'https://github.com/CompleteTech-DiscordApps/guildboard/issues/400',
        'method': 'manual', 'source': 'source.md', 'environmentSource': 'environment.md',
        'status': 'pending', 'limitation': 'No qualifying observation is recorded.',
        'gate': gate, 'cases': list(cases),
    }


class ManualSessionsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))

    def test_oversized_single_row_is_split_without_losing_metadata_or_references(self):
        rows = [row('large', 'client-a', ['c1', 'c2', 'c3', 'c4', 'c5'])]
        result = sessions.packets(rows, 2)
        self.assertEqual([packet['caseCount'] for packet in result], [2, 2, 1])
        self.assertTrue(all(len(packet['rows']) == 1 for packet in result))
        flattened = [case for packet in result for item in packet['rows'] for case in item['cases']]
        self.assertEqual(flattened, ['c1', 'c2', 'c3', 'c4', 'c5'])
        self.assertTrue(sessions.reconcile(rows, result, 2))
        for packet in result:
            self.assertEqual(packet['rows'][0]['limitation'], rows[0]['limitation'])
            self.assertEqual(packet['rows'][0]['status'], 'pending')

    def test_identical_case_labels_on_different_clients_remain_distinct(self):
        rows = [row('startup', 'discord-desktop', ['launch']), row('startup', 'discord-web', ['launch'])]
        result = sessions.packets(rows, 1)
        obligations = [(item['environment'], case) for packet in result for item in packet['rows'] for case in item['cases']]
        self.assertEqual(obligations, [('discord-desktop', 'launch'), ('discord-web', 'launch')])
        self.assertTrue(sessions.reconcile(rows, result, 1))

    def test_shuffled_roster_produces_same_packets(self):
        rows = [row('b', 'local', ['z', 'a']), row('a', 'local', ['q']),
                row('c', 'review', ['x'], owner='Security Engineering', klass='independent_review')]
        self.assertEqual(sessions.packets(rows, 2), sessions.packets(list(reversed(rows)), 2))

    def test_invalid_bounds_and_invalid_roster_are_rejected(self):
        rows = [row('one', 'local', ['a'])]
        for maximum in (0, -1, 1.5, True, '2', None):
            with self.subTest(maximum=maximum), self.assertRaises(ValueError):
                sessions.packets(rows, maximum)
        with self.assertRaises(ValueError):
            sessions.packets([row('one', 'local', [])], 2)
        with self.assertRaises(ValueError):
            sessions.packets([row('one', 'local', ['a', 'a'])], 2)

    def test_reconciliation_rejects_omission_duplication_and_wrong_metadata(self):
        rows = [row('one', 'local', ['a', 'b'])]
        good = sessions.packets(rows, 1)
        self.assertTrue(sessions.reconcile(rows, good, 1))
        omitted = copy.deepcopy(good)
        omitted[0]['rows'][0]['cases'].pop()
        self.assertFalse(sessions.reconcile(rows, omitted, 1))
        duplicated = copy.deepcopy(good)
        duplicated.append(copy.deepcopy(good[0]))
        self.assertFalse(sessions.reconcile(rows, duplicated, 1))
        changed = copy.deepcopy(good)
        changed[-1]['rows'][0]['source'] = 'other.md'
        self.assertFalse(sessions.reconcile(rows, changed, 1))

    def test_checked_in_matrix_gate_is_preserved_and_reconciled(self):
        result = sessions.build(self.report, matrix.G1, 3)
        roster = manual.roster(self.report, matrix.G1)
        self.assertTrue(result['reconciled'])
        self.assertTrue(sessions.reconcile(roster, result['packets'], 3))
        self.assertTrue(all(packet['caseCount'] <= 3 for packet in result['packets']))
        original = {(item['id'], item['environment'], item['gate'], case)
                    for item in roster for case in item['cases']}
        recovered = {(item['id'], item['environment'], item['gate'], case)
                     for packet in result['packets'] for item in packet['rows'] for case in item['cases']}
        # A source row may be split; compare each exact obligation with its identity.
        self.assertEqual(sum(len(item['cases']) for item in roster), sum(packet['caseCount'] for packet in result['packets']))
        self.assertEqual(len(recovered), sum(len(item['cases']) for packet in result['packets'] for item in packet['rows']))
        self.assertEqual(original, recovered)

    def test_cli_requires_valid_gate_and_bound_and_emits_only_complete_json(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(sessions.main(['--gate', matrix.G1, '--max-cases', '2']), 0)
        decoded = json.loads(output.getvalue())
        self.assertEqual(decoded['gate'], matrix.G1)
        self.assertTrue(decoded['reconciled'])
        output = io.StringIO()
        errors = io.StringIO()
        with patch.object(sessions.matrix, 'audit', side_effect=ValueError('bad matrix')):
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                self.assertEqual(sessions.main(['--gate', matrix.G1, '--max-cases', '2']), 1)
        self.assertEqual(output.getvalue(), '')
        self.assertIn('bad matrix', errors.getvalue())


if __name__ == '__main__':
    unittest.main()
