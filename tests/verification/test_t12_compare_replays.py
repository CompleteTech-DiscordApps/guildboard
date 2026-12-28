"""Offline comparisons of independent synthetic replay captures."""
import copy
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t12_synthetic_replay import ReplayConfig, capture

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'scripts/verification/t12_compare_replays.py'


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('ascii')).hexdigest()


class CompareTests(unittest.TestCase):
    def compare(self, left, right):
        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / 'a.json', Path(directory) / 'b.json']
            for path, value in zip(paths, (left, right)):
                path.write_text(json.dumps(value), encoding='utf-8')
            return subprocess.run([sys.executable, '-B', str(SCRIPT), *map(str, paths)], capture_output=True, text=True, timeout=5)

    def test_independent_completed_and_environment(self):
        a, b = capture(), capture()
        b['executedAt'] = '2020-01-01T00:00:00Z'
        b['environment']['machine'] = 'other'
        result = self.compare(a, b)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data['result'], 'identical_completed')
        self.assertTrue(data['environmentChanged'])
        self.assertFalse(data['observationsChanged'])

    def test_changed_load(self):
        result = self.compare(capture(), capture(ReplayConfig(operation_limit=1)))
        self.assertEqual(result.returncode, 1)
        data = json.loads(result.stdout)
        self.assertEqual(data['result'], 'changed')
        self.assertTrue(data['observationsChanged'])
        self.assertFalse(data['environmentChanged'])

    def test_identical_incomplete_and_changed_state(self):
        for config in (ReplayConfig(fixture_available=False), ReplayConfig(interrupt_after_accessibility=True), ReplayConfig(operation_limit=0)):
            result = self.compare(capture(config), capture(config))
            self.assertEqual(result.returncode, 3)
            self.assertEqual(json.loads(result.stdout)['result'], 'identical_incomplete')
        self.assertEqual(self.compare(capture(), capture(ReplayConfig(interrupt_after_accessibility=True))).returncode, 1)

    def test_reject_invalid_and_no_raw_diagnostics(self):
        original = capture()
        for mutate in ('digest', 'pass', 'version', 'identity', 'partial', 'diagnostic'):
            bad = copy.deepcopy(original)
            if mutate == 'digest': bad['observations']['accessibility'][0]['focus'] = 'secret-observation'
            if mutate == 'pass': bad['externalAcceptance']['vps'] = 'pass'
            if mutate == 'version': bad['version'] = True
            if mutate == 'identity': bad['issue'] = 414
            if mutate == 'partial':
                del bad['observations']['load']
                bad['observationsSha256'] = digest(bad['observations'])
            if mutate == 'diagnostic': bad['diagnostic'] = 'secret-observation'
            result = self.compare(original, bad)
            self.assertEqual(result.returncode, 2, mutate)
            self.assertNotIn('secret-observation', result.stdout + result.stderr)

    def test_invalid_file_and_help(self):
        result = subprocess.run([sys.executable, '-B', str(SCRIPT), '/no/such/file', '/no/such/file'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertNotIn('/no/such/file', result.stdout + result.stderr)
        help_result = subprocess.run([sys.executable, '-B', str(SCRIPT), '--help'], capture_output=True, text=True)
        self.assertEqual(help_result.returncode, 0)
        for term in ('0', '1', '2', '3'):
            self.assertIn(term, help_result.stdout)
