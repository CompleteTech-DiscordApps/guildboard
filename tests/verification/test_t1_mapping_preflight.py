import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verification/t1_mapping_preflight.py'


def environment(label='test', host='one.example.test'):
    return {'label': label, 'mappings': [
        {'kind': 'api', 'prefix': '/api', 'target': host + '/api'},
        {'kind': 'asset', 'prefix': '/assets/private', 'target': host + '/assets'},
        {'kind': 'wss', 'prefix': '/socket', 'target': host + '/socket'},
        {'kind': 'fallback', 'prefix': '/', 'target': host},
    ], 'samples': [
        {'path': '/api/boards', 'target': host + '/api'},
        {'path': '/assets/private/a', 'target': host + '/assets'},
        {'path': '/socket/connect', 'target': host + '/socket'},
        {'path': '/apiculture', 'target': host},
    ]}


def run(data):
    return subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps(data),
                          text=True, capture_output=True)


class MappingPreflightTests(unittest.TestCase):
    @unittest.skipUnless(hasattr(os, 'mkfifo'), 'named pipes unavailable')
    def test_writerless_pipe_is_rejected_without_blocking(self):
        with tempfile.TemporaryDirectory() as directory:
            fifo = Path(directory) / 'fixture.json'
            os.mkfifo(fifo)
            result = subprocess.run([sys.executable, str(SCRIPT), str(fifo)],
                                    text=True, capture_output=True, timeout=2)
            self.assertEqual(result.returncode, 1)
            self.assertIn('fixture must be a regular file', result.stderr)
            self.assertLess(len(result.stderr), 500)

    def test_regular_file_argument_and_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / 'fixture.json'
            fixture.write_text(json.dumps({'environments': [environment()]}))
            result = subprocess.run([sys.executable, str(SCRIPT), str(fixture)],
                                    text=True, capture_output=True, timeout=2)
            self.assertEqual(result.returncode, 0, result.stderr)
            result = subprocess.run([sys.executable, str(SCRIPT), directory],
                                    text=True, capture_output=True, timeout=2)
            self.assertEqual(result.returncode, 1)

    def test_good_and_distinct_environments(self):
        result = run({'environments': [environment(), environment('other', 'two.example.test')]})
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_cross_environment_target_is_rejected(self):
        one, two = environment(), environment('other', 'two.example.test')
        two['samples'][0]['target'] = one['samples'][0]['target']
        self.assertNotEqual(run({'environments': [one, two]}).returncode, 0)

    def test_parent_shadow_and_duplicate(self):
        for change in ('shadow', 'duplicate', 'nested_shadow'):
            with self.subTest(change=change):
                env = environment()
                if change == 'shadow':
                    env['mappings'].insert(0, env['mappings'].pop())
                elif change == 'duplicate':
                    env['mappings'].insert(1, copy.deepcopy(env['mappings'][0]))
                else:
                    env['mappings'].insert(0, {'kind': 'other', 'prefix': '/assets', 'target': 'other.example.test'})
                self.assertNotEqual(run({'environments': [env]}).returncode, 0)

    def test_missing_kind_sample_or_wrong_target(self):
        for change in ('kind', 'sample', 'target', 'fallback_sample'):
            with self.subTest(change=change):
                env = environment()
                if change == 'kind':
                    env['mappings'].pop(1)
                elif change == 'sample':
                    env['samples'].pop(1)
                elif change == 'target':
                    env['samples'][0]['target'] = 'wrong.example.test'
                else:
                    env['samples'].pop()
                self.assertNotEqual(run({'environments': [env]}).returncode, 0)

    def test_uncheckable_input_is_bounded_and_not_echoed(self):
        for value in ({}, {'environments': []}, {'environments': [None]},
                      {'environments': [environment(label='x' * 10000)]},
                      {'environments': [dict(environment(), samples=[{'path': '/api/%2f', 'target': 'x'}])]},
                      {'environments': [environment(host='bad..example.test')]}):
            with self.subTest(value=str(value)[:40]):
                result = run(value)
                self.assertNotEqual(result.returncode, 0)
                self.assertLess(len(result.stderr), 500)
                self.assertNotIn('x' * 100, result.stderr)

    def test_invalid_json_duplicate_keys_and_size(self):
        for value in ('{', '{"environments": [], "environments": []}', ' ' * 1000000):
            result = subprocess.run([sys.executable, str(SCRIPT)], input=value, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertLess(len(result.stderr), 500)

    def test_similar_segments_do_not_shadow(self):
        env = environment()
        env['mappings'].insert(0, {'kind': 'other', 'prefix': '/ap', 'target': 'other.example.test'})
        self.assertEqual(run({'environments': [env]}).returncode, 0)


if __name__ == '__main__':
    unittest.main()
