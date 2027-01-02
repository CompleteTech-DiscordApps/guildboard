import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verification/t1_mapping_samples.py'


def environment(label='trial'):
    host = 'edge.example.test'
    return {
        'label': label,
        'mappings': [
            {'kind': 'other', 'prefix': '/app/api/private', 'target': host + '/private'},
            {'kind': 'api', 'prefix': '/app/api', 'target': host + '/api'},
            {'kind': 'asset', 'prefix': '/app/assets', 'target': host + '/assets'},
            {'kind': 'wss', 'prefix': '/app/socket', 'target': host + '/socket'},
            {'kind': 'fallback', 'prefix': '/app', 'target': host},
        ],
        'samples': [
            {'path': '/app/home', 'target': host},
            {'path': '/app/api', 'target': host + '/api'},
            {'path': '/app/assets', 'target': host + '/assets'},
            {'path': '/app/socket', 'target': host + '/socket'},
        ],
    }


def run(fixture):
    return subprocess.run([sys.executable, '-I', str(SCRIPT)],
                          input=json.dumps(fixture), text=True,
                          capture_output=True, timeout=10)


class MappingSamplesTests(unittest.TestCase):
    def test_nested_overrides_root_and_nonroot_fallback(self):
        env = environment()
        env['mappings'][-1]['prefix'] = '/'
        original = copy.deepcopy(env)
        result = run({'environments': [env]})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        expanded = json.loads(result.stdout)['environments'][0]
        self.assertEqual(expanded['samples'][0], original['samples'][0])
        targets = {sample['path']: sample['target'] for sample in expanded['samples']}
        self.assertEqual(targets['/app/api/private/sample'], 'edge.example.test/private')
        self.assertEqual(targets['/app/api/private-sibling'], 'edge.example.test/api')
        self.assertEqual(targets['/app/api-sibling'], 'edge.example.test')
        self.assertEqual(targets['/sample'], 'edge.example.test')

    def test_generated_path_collisions_deduplicate_per_environment(self):
        env = environment()
        env['mappings'].insert(-1, {'kind': 'other', 'prefix': '/app/api-sibling',
                                    'target': 'edge.example.test'})
        result = run({'environments': [env]})
        self.assertEqual(result.returncode, 0, result.stderr)
        expanded = json.loads(result.stdout)['environments'][0]
        paths = [sample['path'] for sample in expanded['samples']]
        self.assertEqual(len(paths), len(set(paths)))
        self.assertEqual(paths.count('/app/api-sibling'), 1)

    def test_each_environment_is_deduplicated_independently(self):
        first = environment('first')
        second = copy.deepcopy(first)
        second['label'] = 'second'
        result = run({'environments': [first, second]})
        self.assertEqual(result.returncode, 0, result.stderr)
        expanded = json.loads(result.stdout)['environments']
        self.assertEqual(expanded[0]['samples'], expanded[1]['samples'])

    def test_uncovered_generated_paths_are_reported_separately(self):
        env = environment()
        env['mappings'].append({'kind': 'other', 'prefix': '/outside',
                                'target': 'edge.example.test/outside'})
        result = run({'environments': [env]})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('uncovered: trial /outside-sibling\n', result.stderr)
        expanded = json.loads(result.stdout)['environments'][0]
        self.assertNotIn('/outside-sibling', {sample['path'] for sample in expanded['samples']})

    def test_expansion_must_fit_existing_preflight_limits(self):
        env = environment()
        env['mappings'] = [
            {'kind': kind, 'prefix': '/r' + str(index),
             'target': 'edge.example.test/r' + str(index)}
            for index, kind in enumerate(('api', 'asset', 'wss', 'fallback'))
        ]
        env['mappings'].extend(
            {'kind': 'other', 'prefix': '/x' + str(index),
             'target': 'edge.example.test/x'} for index in range(96)
        )
        env['samples'] = [{'path': mapping['prefix'], 'target': mapping['target']}
                          for mapping in env['mappings']]
        result = run({'environments': [env]})
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, '')
        self.assertIn('expanded fixture rejected by preflight', result.stderr)

    def test_invalid_original_fixture_produces_no_expanded_output(self):
        env = environment()
        env['samples'] = []
        result = run({'environments': [env]})
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, '')
        self.assertIn('expanded fixture rejected by preflight', result.stderr)


if __name__ == '__main__':
    unittest.main()
