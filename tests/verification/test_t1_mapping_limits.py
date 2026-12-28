import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verification/t1_mapping_preflight.py'
MAX_BYTES = 262144


def environment(label='fixture_label'):
    mappings = [
        {'kind': 'api', 'prefix': '/api', 'target': 'fixture.example/api'},
        {'kind': 'asset', 'prefix': '/asset', 'target': 'fixture.example/asset'},
        {'kind': 'wss', 'prefix': '/socket', 'target': 'fixture.example/socket'},
        {'kind': 'fallback', 'prefix': '/', 'target': 'fixture.example'},
    ]
    return {'label': label, 'mappings': mappings,
            'samples': [{'path': m['prefix'], 'target': m['target']} for m in mappings]}


def encode(envs):
    return json.dumps({'environments': envs}).encode('ascii')


class MappingLimitsTests(unittest.TestCase):
    def check_cli(self, raw, error=None, private_values=()):
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / 'fixture.json'
            fixture.write_bytes(raw)
            stdin = subprocess.run([sys.executable, str(SCRIPT)], input=raw,
                                   capture_output=True, timeout=20)
            file = subprocess.run([sys.executable, str(SCRIPT), str(fixture)],
                                  capture_output=True, timeout=20)
        self.assertEqual((stdin.returncode, stdin.stdout, stdin.stderr),
                         (file.returncode, file.stdout, file.stderr))
        if error is None:
            self.assertEqual((stdin.returncode, stdin.stdout, stdin.stderr),
                             (0, b'mapping preflight passed\n', b''))
        else:
            self.assertEqual(stdin.returncode, 1)
            self.assertEqual(stdin.stdout, b'')
            self.assertEqual(stdin.stderr, ('preflight rejected: ' + error + '\n').encode())
            self.assertLess(len(stdin.stderr), 500)
            for value in private_values:
                self.assertNotIn(value.encode(), stdin.stderr)

    def test_environment_count(self):
        for count in (100, 101):
            with self.subTest(count=count):
                envs = [environment('fixture_label_' + str(i)) for i in range(count)]
                self.check_cli(encode(envs), None if count == 100 else 'invalid environments',
                               ('fixture_label_0', 'fixture.example'))

    def test_mapping_count(self):
        for count in (100, 101):
            with self.subTest(count=count):
                env = environment()
                extra = [{'kind': 'other', 'prefix': '/extra' + str(i),
                          'target': 'fixture.example/extra'} for i in range(count - 4)]
                env['mappings'][-1:-1] = extra
                self.check_cli(encode([env]), None if count == 100 else 'invalid mappings',
                               ('fixture_label', 'fixture.example', '/extra0'))

    def test_sample_count(self):
        for count in (100, 101):
            with self.subTest(count=count):
                env = environment()
                env['samples'].extend([dict(env['samples'][0]) for _ in range(count - 4)])
                self.check_cli(encode([env]), None if count == 100 else 'invalid samples',
                               ('fixture_label', 'fixture.example'))

    def test_label_length(self):
        for length in (64, 65):
            with self.subTest(length=length):
                label = 'L' * length
                self.check_cli(encode([environment(label)]),
                               None if length == 64 else 'invalid environment label', (label,))

    def test_host_component_length(self):
        for length in (63, 64):
            with self.subTest(length=length):
                env = environment()
                target = 'h' * length + '.example/path'
                env['mappings'][0]['target'] = target
                env['samples'][0]['target'] = target
                self.check_cli(encode([env]), None if length == 63 else 'invalid mapping value',
                               (target,))

    def test_route_length(self):
        for field in ('mapping', 'sample'):
            for length in (256, 257):
                with self.subTest(field=field, length=length):
                    env = environment()
                    route = ('/' if field == 'mapping' else '/api/')
                    route += 'r' * (length - len(route))
                    if field == 'mapping':
                        env['mappings'][0]['prefix'] = route
                    env['samples'][0]['path'] = route
                    error = None if length == 256 else 'invalid ' + field + ' value'
                    self.check_cli(encode([env]), error, (route,))

    def test_target_length(self):
        for field in ('mapping', 'sample'):
            for length in (256, 257):
                with self.subTest(field=field, length=length):
                    env = environment()
                    target = 'fixture.example/' + 't' * (length - len('fixture.example/'))
                    env['mappings'][0]['target'] = (target if field == 'mapping'
                                                     else target[:256])
                    env['samples'][0]['target'] = target
                    error = None if length == 256 else 'invalid ' + field + ' value'
                    self.check_cli(encode([env]), error, (target,))

    def test_byte_limit_with_json_whitespace(self):
        raw = encode([environment()])
        raw += b' ' * (MAX_BYTES - len(raw))
        self.assertEqual(len(raw), MAX_BYTES)
        self.check_cli(raw)
        self.check_cli(raw + b' ', 'fixture too large', ('fixture_label', 'fixture.example'))


if __name__ == '__main__':
    unittest.main()
