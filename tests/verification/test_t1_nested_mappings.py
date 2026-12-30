"""Offline stdin checks for ordered nested mapping fixtures, not live routing."""
import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verification/t1_mapping_preflight.py'


def environment(label, directory):
    targets = {kind: 'fixture.example.test/' + directory + '/' + kind
               for kind in ('child', 'api', 'asset', 'wss', 'fallback')}
    return {
        'label': label,
        'mappings': [
            {'kind': 'other', 'prefix': '/app/api/private', 'target': targets['child']},
            {'kind': 'api', 'prefix': '/app/api', 'target': targets['api']},
            {'kind': 'asset', 'prefix': '/app/assets', 'target': targets['asset']},
            {'kind': 'wss', 'prefix': '/app/socket', 'target': targets['wss']},
            {'kind': 'fallback', 'prefix': '/app', 'target': targets['fallback']},
        ],
        'samples': [
            {'path': path, 'target': targets[kind]}
            for path, kind in (
                ('/app/api/private', 'child'),
                ('/app/api/private/item', 'child'),
                ('/app/api/privately', 'api'),
                ('/app/api', 'api'),
                ('/app/api/boards', 'api'),
                ('/app/assets', 'asset'),
                ('/app/assets/item', 'asset'),
                ('/app/socket', 'wss'),
                ('/app/socket/connect', 'wss'),
                ('/app', 'fallback'),
                ('/app/home', 'fallback'),
                ('/app/apis', 'fallback'),
                ('/app/assets2', 'fallback'),
                ('/app/sockets', 'fallback'),
            )
        ],
    }


def run(environments):
    return subprocess.run(
        [sys.executable, str(SCRIPT)], input=json.dumps({'environments': environments}),
        text=True, capture_output=True, timeout=5,
    )


class NestedMappingsTests(unittest.TestCase):
    def assert_passes(self, environments):
        result = run(environments)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, 'mapping preflight passed\n')
        self.assertEqual(result.stderr, '')

    def assert_rejected(self, environments, reason):
        result = run(environments)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, '')
        self.assertEqual(result.stderr, 'preflight rejected: ' + reason + '\n')
        self.assertLess(len(result.stderr), 200)
        for env in environments:
            self.assertNotIn(env['label'], result.stderr)
            for mapping in env['mappings']:
                self.assertNotIn(mapping['prefix'], result.stderr)
                self.assertNotIn(mapping['target'], result.stderr)
            for sample in env['samples']:
                self.assertNotIn(sample['path'], result.stderr)
                self.assertNotIn(sample['target'], result.stderr)

    def test_exact_descendants_and_sibling_segments(self):
        env = environment('first', 'one')
        self.assert_passes([env])
        # Each declared target matters, including sibling paths that must fall
        # through to the parent. Keep the rest of the coverage samples intact.
        for index, sample in enumerate(env['samples']):
            with self.subTest(path=sample['path']):
                bad = copy.deepcopy(env)
                bad['samples'][index]['target'] = 'wrong.example.test/directory'
                self.assert_rejected([bad], 'sample does not resolve to declared target')

    def test_nested_child_does_not_supply_api_coverage_even_with_same_target(self):
        for same_target in (False, True):
            with self.subTest(same_target=same_target):
                env = environment('first', 'one')
                if same_target:
                    env['mappings'][0]['target'] = env['mappings'][1]['target']
                    for sample in env['samples'][:2]:
                        sample['target'] = env['mappings'][1]['target']
                env['samples'] = [sample for sample in env['samples']
                                  if sample['path'] not in (
                                      '/app/api', '/app/api/boards', '/app/api/privately')]
                self.assert_rejected([env], 'required mapping lacks sample')

    def test_outside_fallback_uncovered_sample_and_parent_first(self):
        for change, reason in (
            ('required', 'fallback does not cover required prefix'),
            ('sample', 'sample does not resolve to declared target'),
            ('parent', 'parent precedes child'),
        ):
            with self.subTest(change=change):
                env = environment('first', 'one')
                if change == 'required':
                    env['mappings'][1]['prefix'] = '/outside/api'
                elif change == 'sample':
                    env['samples'].append({'path': '/application',
                                           'target': env['mappings'][-1]['target']})
                else:
                    env['mappings'].insert(0, {'kind': 'other', 'prefix': '/app/api/private/deep',
                                               'target': 'deep.example.test/route'})
                    env['mappings'][0], env['mappings'][1] = env['mappings'][1], env['mappings'][0]
                self.assert_rejected([env], reason)

    def test_environments_are_checked_independently(self):
        first = environment('first', 'one')
        second = environment('second', 'two')
        self.assert_passes([first, second])
        for index in range(len(second['samples'])):
            with self.subTest(path=second['samples'][index]['path']):
                changed = copy.deepcopy(second)
                changed['samples'][index]['target'] = first['samples'][index]['target']
                self.assert_rejected([first, changed], 'sample does not resolve to declared target')
        changed = copy.deepcopy(second)
        changed['mappings'][0], changed['mappings'][1] = changed['mappings'][1], changed['mappings'][0]
        self.assert_rejected([first, changed], 'parent precedes child')


if __name__ == '__main__':
    unittest.main()
