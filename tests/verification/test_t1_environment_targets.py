import copy
import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verification/t1_environment_targets.py'
SPEC = importlib.util.spec_from_file_location('t1_environment_targets', SCRIPT)
targets = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(targets)


def environment(label, host, root=''):
    return {
        'label': label,
        'mappings': [
            {'kind': 'api', 'prefix': '/api', 'target': host + root + '/api'},
            {'kind': 'asset', 'prefix': '/assets', 'target': host + root + '/assets'},
            {'kind': 'wss', 'prefix': '/socket', 'target': host + root + '/socket'},
            {'kind': 'fallback', 'prefix': '/', 'target': host + root},
        ],
        'samples': [
            {'path': '/api/x', 'target': host + root + '/api'},
            {'path': '/assets/x', 'target': host + root + '/assets'},
            {'path': '/socket/x', 'target': host + root + '/socket'},
            {'path': '/x', 'target': host + root},
        ],
    }


def fixture(envs, expected=None):
    return {'environments': envs, 'expected_shared': expected or []}


class EnvironmentTargetTests(unittest.TestCase):
    def test_isolated_environments_have_no_sharing(self):
        result = targets.analyze(fixture([
            environment('dev', 'dev.example.test'),
            environment('stage', 'stage.example.test'),
        ]))
        self.assertEqual(result['unexpected'], [])
        self.assertEqual(result['unused_expectations'], [])

    def test_duplicate_host_with_distinct_directories_is_reported(self):
        result = targets.analyze(fixture([
            environment('dev', 'shared.example.test', '/dev'),
            environment('stage', 'shared.example.test', '/stage'),
        ]))
        self.assertTrue(any(item['type'] == 'shared_host_distinct_directories'
                            and item['kind'] == 'api'
                            for item in result['unexpected']))

    def test_mixed_case_shared_host_is_reported_canonically_and_matches_expectation(self):
        envs = [
            environment('dev', 'Shared.Example.test', '/dev'),
            environment('stage', 'shared.example.test', '/stage'),
        ]
        result = targets.analyze(fixture(envs))
        api = next(item for item in result['unexpected'] if item['kind'] == 'api')
        self.assertEqual(api['type'], 'shared_host_distinct_directories')
        self.assertEqual(api['host'], 'shared.example.test')
        expected = [{'kind': 'api', 'host': 'SHARED.EXAMPLE.TEST',
                     'directories': ['/dev/api', '/stage/api'],
                     'environments': ['dev', 'stage'],
                     'type': 'shared_host_distinct_directories'}]
        matched = targets.analyze(fixture(envs, expected))
        self.assertFalse(any(item['kind'] == 'api' for item in matched['unexpected']))
        self.assertEqual(matched['unused_expectations'], [])

    def test_mixed_case_exact_reuse_is_reported_canonically_and_matches_expectation(self):
        envs = [
            environment('dev', 'Shared.Example.test'),
            environment('stage', 'shared.example.test'),
        ]
        result = targets.analyze(fixture(envs))
        api = next(item for item in result['unexpected'] if item['kind'] == 'api')
        self.assertEqual(api['type'], 'exact_reuse')
        self.assertEqual(api['host'], 'shared.example.test')
        expected = [{'kind': 'api', 'host': 'SHARED.EXAMPLE.TEST',
                     'directories': ['/api'], 'environments': ['dev', 'stage'],
                     'type': 'exact_reuse'}]
        matched = targets.analyze(fixture(envs, expected))
        self.assertFalse(any(item['kind'] == 'api' for item in matched['unexpected']))
        self.assertEqual(matched['unused_expectations'], [])

    def test_shared_host_expectation_matches_exact_environment_and_directories(self):
        envs = [environment('dev', 'shared.example.test', '/dev'),
                environment('stage', 'shared.example.test', '/stage')]
        expected = [{'kind': 'api', 'host': 'shared.example.test',
                     'directories': ['/dev/api', '/stage/api'],
                     'environments': ['dev', 'stage'],
                     'type': 'shared_host_distinct_directories'}]
        result = targets.analyze(fixture(envs, expected))
        self.assertFalse(any(item['kind'] == 'api' for item in result['unexpected']))
        self.assertEqual(result['unused_expectations'], [])

    def test_exact_scoped_expectation_covers_only_its_matching_sharing(self):
        envs = [environment('dev', 'shared.example.test'),
                environment('stage', 'shared.example.test')]
        expected = [{'kind': 'api', 'host': 'shared.example.test',
                     'directories': ['/api'], 'environments': ['dev', 'stage'],
                     'type': 'exact_reuse'}]
        result = targets.analyze(fixture(envs, expected))
        self.assertFalse(any(item['kind'] == 'api' for item in result['unexpected']))
        self.assertEqual(result['unused_expectations'], [])

    def test_partial_exception_leaves_unexpected_sharing_and_unused_scope(self):
        envs = [environment('dev', 'shared.example.test'),
                environment('stage', 'shared.example.test')]
        expected = [{'kind': 'api', 'host': 'shared.example.test',
                     'directories': ['/api'], 'environments': ['dev', 'stage'],
                     'type': 'exact_reuse'}]
        result = targets.analyze(fixture(envs, expected))
        self.assertFalse(any(item['kind'] == 'api' for item in result['unexpected']))
        self.assertTrue(any(item['kind'] == 'asset' for item in result['unexpected']))
        self.assertEqual(result['unused_expectations'], [])

    def test_optional_mappings_are_included(self):
        one = environment('dev', 'dev.example.test')
        two = environment('stage', 'stage.example.test')
        for env in (one, two):
            env['mappings'].insert(-1, {'kind': 'other', 'prefix': '/preview',
                                        'target': 'shared.example.test/preview'})
        result = targets.analyze(fixture([one, two]))
        self.assertTrue(any(item['kind'] == 'other' for item in result['unexpected']))

    def test_invalid_preflight_input_is_rejected(self):
        invalid = fixture([environment('dev', 'dev.example.test')])
        invalid['environments'][0]['samples'].pop()
        with self.assertRaises(targets.Invalid):
            targets.analyze(invalid)

    def test_ordering_independence(self):
        first, second = environment('dev', 'shared.example.test'), environment('stage', 'shared.example.test')
        left = targets.analyze(fixture([first, second]))
        right_input = fixture([copy.deepcopy(second), copy.deepcopy(first)])
        right_input['expected_shared'] = list(reversed(right_input['expected_shared']))
        right = targets.analyze(right_input)
        self.assertEqual(left, right)

    def test_expected_scope_and_shape_are_validated(self):
        base = fixture([environment('dev', 'dev.example.test')])
        for expected in (
            {'kind': 'api', 'host': 'shared.example.test', 'directories': ['/api'],
             'environments': ['dev'], 'type': 'exact_reuse'},
            [{'kind': 'api', 'host': 'shared.example.test', 'directories': ['/api'],
              'environments': ['missing'], 'type': 'exact_reuse'}],
            [{'kind': 'api', 'host': 'shared.example.test', 'directories': [],
              'environments': ['dev'], 'type': 'exact_reuse'}],
        ):
            bad = copy.deepcopy(base)
            bad['expected_shared'] = expected
            with self.subTest(expected=expected), self.assertRaises(targets.Invalid):
                targets.analyze(bad)


if __name__ == '__main__':
    unittest.main()
