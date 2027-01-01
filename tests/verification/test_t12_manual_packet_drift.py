import contextlib
import copy
import io
import json
import unittest
from unittest.mock import patch

from scripts.verification import t12_manual_observations as manual
from scripts.verification import t12_manual_packet_drift as drift
from scripts.verification import t12_manual_sessions as sessions
from scripts.verification import t12_regression_matrix as matrix


def row(*cases, **updates):
    return {
        'gate': matrix.G1, 'id': 'controls', 'environment': 'desktop',
        'class': 'real_discord', 'owner': 'Quality Engineering', 'method': 'manual',
        'issue': 414, 'issueId': 'GB-T12.04.01.V1',
        'issueUrl': 'https://github.com/CompleteTech-DiscordApps/guildboard/issues/414',
        'source': 'instructions.md', 'environmentSource': 'clients.json#/0',
        'status': 'blocked', 'limitation': 'Awaiting client access.',
        'cases': list(cases), **updates,
    }


def keys(findings):
    return [(item['gate'], item['id'], item['environment'], item['case']) for item in findings]


class ManualPacketDriftTest(unittest.TestCase):
    def test_unchanged_audited_roster_and_split_packet_rows(self):
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        for gate in ('all', *matrix.GATES):
            with self.subTest(gate=gate):
                roster = manual.roster(report, gate)
                fragments = [item for packet in sessions.packets(roster, 1) for item in packet['rows']]
                self.assertEqual(drift.compare(roster, fragments[::-1]),
                                 {'added': [], 'retired': [], 'changed': []})

    def test_split_and_reordered_inputs_give_same_sorted_findings_without_mutation(self):
        prepared = [row('z', 'b', 'a', 'd'), row('c', id='other')]
        current = [row('f', 'b', 'e', 'a', owner='Accessibility'), row('c', id='other')]
        original = copy.deepcopy((prepared, current))
        result = drift.compare(prepared, current, max_cases=2)
        self.assertEqual((prepared, current), original)
        self.assertEqual(result, drift.compare(
            [prepared[1], row('b', 'd'), row('a', 'z')],
            [current[1], row('e', 'a', 'b', 'f', owner='Accessibility')], max_cases=2))
        for category, cases in [('added', ['e', 'f']), ('retired', ['d', 'z']), ('changed', ['a', 'b'])]:
            self.assertEqual(keys(result[category]), [(matrix.G1, 'controls', 'desktop', c) for c in cases])
        self.assertEqual(result['added'][0]['current']['owner'], 'Accessibility')
        self.assertEqual(result['retired'][0]['prepared']['owner'], 'Quality Engineering')

    def test_environment_move_retains_other_gates_environments_and_tasks(self):
        kept = [row('focus', gate=matrix.G3), row('focus', environment='tablet'),
                row('focus', id='keyboard')]
        result = drift.compare([row('focus'), *kept], [*kept, row('focus', environment='phone')])
        self.assertEqual(keys(result['retired']), [(matrix.G1, 'controls', 'desktop', 'focus')])
        self.assertEqual(keys(result['added']), [(matrix.G1, 'controls', 'phone', 'focus')])
        self.assertEqual(result['changed'], [])

    def test_gate_move_is_separate_even_for_identical_issue_and_case(self):
        result = drift.compare([row('focus')], [row('focus', gate=matrix.G2)])
        self.assertEqual(keys(result['retired']), [(matrix.G1, 'controls', 'desktop', 'focus')])
        self.assertEqual(keys(result['added']), [(matrix.G2, 'controls', 'desktop', 'focus')])
        self.assertEqual(result['changed'], [])

    def test_each_plan_field_changes_independently_on_retained_cases_only(self):
        changes = {'source': 'steps.md', 'environmentSource': 'clients.json#/3',
                   'class': 'independent_review', 'owner': 'Security Engineering',
                   'limitation': 'Physical device required.', 'issue': 417,
                   'issueId': 'GB-T12.04.02.V1',
                   'issueUrl': 'https://github.com/CompleteTech-DiscordApps/guildboard/issues/417'}
        old = row('keep', 'remove')
        for field, value in changes.items():
            with self.subTest(field=field):
                result = drift.compare([old], [row('add', 'keep', **{field: value})])
                self.assertEqual(keys(result['changed']), [(matrix.G1, 'controls', 'desktop', 'keep')])
                change, = result['changed']
                self.assertEqual(change['changedFields'], [field])
                self.assertEqual(change['prepared'][field], old[field])
                self.assertEqual(change['current'][field], value)

    def test_print_locations_follow_each_gate_group_and_case_fragment(self):
        # Only the earlier G2 task consumes a slot in the prepared G2 packet.
        earlier = row('a', id='access', gate=matrix.G2)
        other_gate = row('a', id='access')
        target = row('b', 'c', 'd', gate=matrix.G2)
        prepared = [earlier, other_gate, target]
        current = [earlier, other_gate, dict(target, owner='Accessibility', source='steps.md')]
        changes = drift.compare(prepared, current, max_cases=2)['changed']
        self.assertEqual([item['case'] for item in changes], ['b', 'c', 'd'])
        for side, locations in [('prepared', [(1, 2), (2, 1), (2, 1)]),
                                ('current', [(1, 1), (1, 1), (2, 1)])]:
            self.assertEqual([(item[side]['packet'], item[side]['row']) for item in changes], locations)
        self.assertTrue(all(item['changedFields'] == ['owner', 'source'] for item in changes))
        # Repagination alone must not mark the remaining instructions stale.
        self.assertEqual(drift.compare(prepared, prepared[1:], max_cases=2)['changed'], [])

    def test_added_and_retired_case_locations_match_the_printed_roster(self):
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        roster = manual.roster(report, 'all')
        added = drift.compare([], roster, max_cases=3)['added']
        retired = drift.compare(roster, [], max_cases=3)['retired']
        expected = {}
        for gate in matrix.GATES:
            for packet in sessions.build(report, gate, 3)['packets']:
                for position, fragment in enumerate(packet['rows'], 1):
                    for case in fragment['cases']:
                        key = (gate, fragment['id'], fragment['environment'], case)
                        expected[key] = (packet['packet'], position)
        for findings, side in [(added, 'current'), (retired, 'prepared')]:
            self.assertEqual(keys(findings), sorted(expected))
            self.assertEqual([(item[side]['packet'], item[side]['row']) for item in findings],
                             [expected[key] for key in sorted(expected)])

    def test_observation_annotations_never_affect_or_appear_in_findings(self):
        old = row('keep', 'retire', outcome='private-old', observer='private-observer')
        new = row('keep', 'add', outcome='private-new', receipt={'result': 'private-result'})
        result = drift.compare([old], [new])
        self.assertEqual(result['changed'], [])
        new['limitation'] = 'Needs a new device.'
        result = drift.compare([old], [new], max_cases=1)
        self.assertEqual(result['changed'][0]['changedFields'], ['limitation'])
        for excluded in ('private', 'observer', 'outcome', 'receipt', 'status'):
            self.assertNotIn(excluded, json.dumps(result))

    def test_ambiguous_duplicates_are_rejected_on_either_side(self):
        for rows in ([row('x', 'x')], [row('x'), row('x')], [row('x', 'y'), row('z', 'x')],
                     [row('x'), row('y', owner='Other')], [row('x'), row('x', issue=417)]):
            for pair in ((rows, []), ([], rows)):
                with self.subTest(pair=pair), self.assertRaises(ValueError):
                    drift.compare(*pair)

    def test_invalid_manual_rosters_and_print_bounds(self):
        missing = row('x')
        del missing['environmentSource']
        for invalid in (None, {}, [None], [missing], [row()], [row(' ')], [row(1)],
                        [row(cases='x')], [row('x', gate='all')], [row('x', id=[])],
                        [row('x', issue=True)], [row('x', method='automated')], [row('x', status='pass')]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                drift.compare([], invalid)
        for bound in (False, 0, -1, 1.5):
            with self.subTest(bound=bound), self.assertRaises(ValueError):
                drift.compare([], [], max_cases=bound)

    def test_short_file_cannot_expand_into_unbounded_repeated_instructions(self):
        many = [row(*(str(i) for i in range(100)), limitation='x' * 50000)]
        self.assertLess(len(json.dumps(many)), drift.MAX_BYTES)
        with self.assertRaises(ValueError):
            drift.compare([], many)

    def run_cli(self, first, second):
        output, errors = io.StringIO(), io.StringIO()
        with patch('builtins.open', side_effect=[io.BytesIO(first), io.BytesIO(second)]), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            code = drift.main(['prepared.json', 'current.json', '--max-cases', '2'])
        return code, output.getvalue(), errors.getvalue()

    def test_cli_compares_supplied_files_and_emits_no_partial_report_on_error(self):
        data = json.dumps([row('focus')]).encode()
        code, output, errors = self.run_cli(b'[]', data)
        self.assertEqual((code, errors), (0, ''))
        self.assertEqual(json.loads(output), drift.compare([], [row('focus')], max_cases=2))
        for bad in (b'private', b'\xff', data.replace(b'"id":', b'"id": "private", "id":'),
                    data.replace(b'414,', b'NaN,'), b' ' * drift.MAX_BYTES + b'[]'):
            with self.subTest(size=len(bad)):
                code, output, errors = self.run_cli(data, bad)
                self.assertNotEqual(code, 0)
                self.assertEqual(output, '')
                self.assertTrue(errors)
                self.assertNotIn('private', errors)

        duplicate = json.dumps([row('private'), row('private')]).encode()
        code, output, errors = self.run_cli(data, duplicate)
        self.assertEqual((code, output), (1, ''))
        self.assertIn('duplicate manual case', errors)
        self.assertNotIn('private', errors)


if __name__ == '__main__':
    unittest.main()
