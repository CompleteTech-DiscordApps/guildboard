import copy
import unittest
from unittest.mock import patch
import subprocess

from scripts.verification import manual_packets_ci as checker


def row(name, environment, cases, *, owner='Quality Engineering', klass='hosted_ci',
        limitation='No qualifying observation is recorded.', gate='GB-T13.G1'):
    return {
        'id': name, 'environment': environment, 'class': klass, 'owner': owner,
        'issue': 416, 'issueId': 'GB-T12.04.02.T1',
        'issueUrl': 'https://github.com/CompleteTech-DiscordApps/guildboard/issues/416',
        'method': 'manual', 'source': 'source.md', 'environmentSource': 'environment.md',
        'status': 'pending', 'limitation': limitation, 'gate': gate, 'cases': list(cases),
    }


def document(roster, maximum=2, gate='GB-T13.G1'):
    packets = []
    for index, item in enumerate(roster, 1):
        for offset in range(0, len(item['cases']), maximum):
            fragment = {field: item[field] for field in checker.FIELDS}
            fragment['cases'] = item['cases'][offset:offset + maximum]
            count = len(fragment['cases'])
            packets.append({'environment': item['environment'], 'class': item['class'],
                            'owner': item['owner'], 'caseCount': count,
                            'rows': [fragment], 'packet': index})
    return {'gate': gate, 'maxCases': maximum, 'reconciled': True, 'packets': packets}


class ManualPacketsCiTest(unittest.TestCase):
    def setUp(self):
        self.roster = [row('a', 'browser-a', ['launch', 'reconnect']),
                       row('b', 'browser-b', ['keyboard'], owner='Accessibility',
                           klass='manual_accessibility', limitation='Real device check pending.')]
        self.good = document(self.roster)

    def test_accepts_complete_packets_and_independent_obligation_count(self):
        result = checker.compare(self.roster, self.good, 'GB-T13.G1', 2)
        self.assertEqual((result['rows'], result['environments'], result['caseObligations']), (2, 2, 3))

    def test_rejects_missing_obligation(self):
        missing = copy.deepcopy(self.good)
        missing['packets'][0]['rows'][0]['cases'].pop()
        missing['packets'][0]['caseCount'] -= 1
        with self.assertRaisesRegex(checker.CheckError, 'missing'):
            checker.compare(self.roster, missing, 'GB-T13.G1', 2)

    def test_rejects_duplicate_obligation(self):
        duplicated = copy.deepcopy(self.good)
        duplicated['packets'].append(copy.deepcopy(duplicated['packets'][0]))
        with self.assertRaisesRegex(checker.CheckError, 'extra'):
            checker.compare(self.roster, duplicated, 'GB-T13.G1', 2)

    def test_rejects_misgrouped_packet(self):
        misgrouped = copy.deepcopy(self.good)
        misgrouped['packets'][0]['owner'] = 'Someone Else'
        with self.assertRaises(checker.CheckError):
            checker.compare(self.roster, misgrouped, 'GB-T13.G1', 2)

    def test_accepts_reordered_packets(self):
        reordered = copy.deepcopy(self.good)
        reordered['packets'].reverse()
        self.assertEqual(checker.compare(self.roster, reordered, 'GB-T13.G1', 2)['caseObligations'], 3)

    def test_owner_class_limitation_and_gate_are_obligations(self):
        for field, value in (('owner', 'Different owner'), ('class', 'different_class'),
                             ('limitation', 'Different limitation'), ('gate', 'GB-T13.G2')):
            with self.subTest(field=field):
                changed = copy.deepcopy(self.good)
                changed['packets'][0]['rows'][0][field] = value
                with self.assertRaises(checker.CheckError):
                    checker.compare(self.roster, changed, 'GB-T13.G1', 2)

    def test_accepts_independently_confirmed_empty_roster(self):
        self.assertEqual(checker.compare([], document([]), 'GB-T13.G1', 2),
                         {'rows': 0, 'environments': 0, 'caseObligations': 0, 'cases': checker.Counter()})

    def test_rejects_duplicate_json_object_keys(self):
        with self.assertRaisesRegex(checker.CheckError, 'duplicate JSON key'):
            checker.decode('{"gate":"GB-T13.G1","gate":"GB-T13.G2"}')

    def test_rejects_malformed_json(self):
        with self.assertRaises(checker.CheckError):
            checker.decode('{not json')

    def test_subprocess_timeout_is_bounded_and_reported(self):
        with patch.object(checker.subprocess, 'run', side_effect=subprocess.TimeoutExpired('cli', 30)):
            with self.assertRaisesRegex(checker.CheckError, 'exceeded 30s'):
                checker.run_cli('GB-T13.G1', 1)


if __name__ == '__main__':
    unittest.main()
