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

    def test_reject_invalid_capture_times_on_either_side(self):
        original = capture()
        for timestamp in (
            '2026-12-28T12:30:00.123456garbageZ',
            '2026-12-28T12:30:00.123456Z',
            '2026-12-28T12:30:00+00:00Z',
            '2026-12-28 12:30:00Z',
            '20261228T123000Z',
            '2026-12-28T12:30Z',
            '2026-02-29T12:30:00Z',
            '2026-12-28T24:00:00Z',
            '2026-12-28T12:30:00',
            None,
        ):
            bad = dict(original, executedAt=timestamp)
            for left, right in ((bad, original), (original, bad), (bad, bad)):
                with self.subTest(timestamp=timestamp, invalid_left=left is bad, invalid_right=right is bad):
                    result = self.compare(left, right)
                    self.assertEqual(result.returncode, 2)
                    self.assertEqual(result.stdout, '')
                    self.assertEqual(result.stderr, 'invalid capture\n')

    def test_valid_capture_times_do_not_change_trace_equality(self):
        first = dict(capture(), executedAt='2024-02-29T23:59:59Z')
        second = dict(first, executedAt='2024-03-01T00:00:00Z')
        result = self.compare(first, second)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['result'], 'identical_completed')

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

    def test_reject_malformed_trace_records_with_valid_digests_on_either_side(self):
        original = capture()
        paths = (
            ('accessibility', 0, 'key'), ('accessibility', 0, 'focus'),
            ('accessibility', 0, 'announcement'), ('load', 'operation_limit'),
            ('load', 'resource_limit_units'), ('load', 'accepted_operations'),
            ('load', 'stop_reason'), ('load', 'samples'),
            ('load', 'samples', 0, 'resource_units'), ('load', 'samples', 0, 'outcome'),
            ('vps', 0, 'event'), ('vps', 0, 'status'),
            ('vps', 2, 'elapsed_ticks'), ('vps', 2, 'state'),
        )
        for path in paths:
            for action in ('missing', 'wrong_type'):
                with self.subTest(path=path, action=action):
                    bad = copy.deepcopy(original)
                    parent = bad['observations']
                    for key in path[:-1]:
                        parent = parent[key]
                    if action == 'missing':
                        del parent[path[-1]]
                    else:
                        parent[path[-1]] = True if type(parent[path[-1]]) is int else None
                    bad['observationsSha256'] = digest(bad['observations'])
                    for left, right in ((bad, original), (original, bad), (bad, bad)):
                        self.assertEqual(self.compare(left, right).returncode, 2)
        for trace in ('accessibility', 'vps'):
            bad = copy.deepcopy(original)
            bad['observations'][trace] = [None]
            bad['observationsSha256'] = digest(bad['observations'])
            self.assertEqual(self.compare(bad, original).returncode, 2)
        bad = capture(ReplayConfig(interrupt_after_accessibility=True))
        bad['observations']['accessibility'][0] = None
        bad['observationsSha256'] = digest(bad['observations'])
        self.assertEqual(self.compare(bad, bad).returncode, 2)

    def test_vps_event_requires_its_own_record_shape(self):
        original = capture()
        for index, replacement in (
            (0, {'event': 'https-response', 'elapsed_ticks': 1, 'state': 'idle'}),
            (1, {'event': 'wss-upgrade', 'elapsed_ticks': 1, 'state': 'idle'}),
            (2, {'event': 'wss-idle', 'status': 101}),
            (-1, {'event': 'wss-reconnect', 'elapsed_ticks': 1, 'state': 'idle'}),
            (0, {'event': 'unknown', 'status': 200}),
        ):
            with self.subTest(event=replacement['event']):
                bad = copy.deepcopy(original)
                bad['observations']['vps'][index] = replacement
                bad['observationsSha256'] = digest(bad['observations'])
                for left, right in ((bad, original), (original, bad), (bad, bad)):
                    self.assertEqual(self.compare(left, right).returncode, 2)

    def test_completed_load_limit_bounds(self):
        original = capture()
        for limit in (0, 17):
            with self.subTest(limit=limit):
                bad = copy.deepcopy(original)
                bad['observations']['load']['operation_limit'] = limit
                bad['observationsSha256'] = digest(bad['observations'])
                for left, right in ((bad, original), (original, bad), (bad, bad)):
                    self.assertEqual(self.compare(left, right).returncode, 2)
        low, high = capture(ReplayConfig(operation_limit=1)), capture(ReplayConfig(operation_limit=16))
        self.assertEqual(self.compare(low, low).returncode, 0)
        self.assertEqual(self.compare(high, high).returncode, 0)
        self.assertEqual(self.compare(low, high).returncode, 1)

    def assert_invalid_trace(self, original, bad):
        bad['observationsSha256'] = digest(bad['observations'])
        for left, right in ((bad, original), (original, bad), (bad, bad)):
            with self.subTest(invalid_left=left is bad, invalid_right=right is bad):
                self.assertEqual(self.compare(left, right).returncode, 2)

    def test_vps_requires_complete_ordered_sequence(self):
        original = capture()
        events = original['observations']['vps']
        for indices in ((0,), (0, 1, 2, 4), (1, 0, 2, 3, 4), (0, 1, 2, 3, 4, 4)):
            with self.subTest(indices=indices):
                bad = copy.deepcopy(original)
                bad['observations']['vps'] = [events[i] for i in indices]
                self.assert_invalid_trace(original, bad)

    def test_keyboard_sequence_finishes_before_interruption(self):
        for interrupted in (False, True):
            original = capture(ReplayConfig(interrupt_after_accessibility=interrupted))
            for indices in ((0,), (0, 2, 1)):
                with self.subTest(interrupted=interrupted, indices=indices):
                    bad = copy.deepcopy(original)
                    events = original['observations']['accessibility']
                    bad['observations']['accessibility'] = [events[i] for i in indices]
                    self.assert_invalid_trace(original, bad)

    def test_load_count_matches_samples_within_limit(self):
        original = capture()
        for limit, count in ((3, -1), (3, 17), (3, 1), (1, 2)):
            with self.subTest(limit=limit, count=count):
                bad = copy.deepcopy(original)
                bad['observations']['load'].update(operation_limit=limit, accepted_operations=count)
                self.assert_invalid_trace(original, bad)

    def test_load_stops_once_for_the_reported_reason(self):
        original = capture()
        for change in ('missing_stop', 'early_stop', 'unknown_outcome', 'wrong_reason'):
            with self.subTest(change=change):
                bad = copy.deepcopy(original)
                load = bad['observations']['load']
                samples = load['samples']
                if change == 'missing_stop':
                    samples.pop()
                elif change == 'early_stop':
                    samples.reverse()
                elif change == 'unknown_outcome':
                    samples[-1]['outcome'] = 'unknown'
                else:
                    load['stop_reason'] = 'operation_limit'
                self.assert_invalid_trace(original, bad)

    def test_exhaustion_requires_all_four_samples(self):
        original = capture(ReplayConfig(operation_limit=4))
        changed = copy.deepcopy(original)
        load = changed['observations']['load']
        load.update(accepted_operations=4, stop_reason='fixture_exhausted')
        load['samples'] = [{'resource_units': n, 'outcome': 'accepted'} for n in (2, 4, 5, 1)]
        changed['observationsSha256'] = digest(changed['observations'])
        self.assertEqual(self.compare(original, changed).returncode, 1)
        load['samples'].pop()
        load['accepted_operations'] = 3
        self.assert_invalid_trace(original, changed)

    def test_first_sample_can_stop_load(self):
        original = capture()
        changed = copy.deepcopy(original)
        load = changed['observations']['load']
        load['samples'] = load['samples'][-1:]
        load['accepted_operations'] = 0
        changed['observationsSha256'] = digest(changed['observations'])
        self.assertEqual(self.compare(original, changed).returncode, 1)

    def test_changed_observed_values_are_valid(self):
        original = capture()
        changed = copy.deepcopy(original)
        changed['observations']['accessibility'][0]['focus'] = 'different'
        changed['observations']['load']['samples'][0]['resource_units'] = 99
        changed['observations']['vps'][0]['status'] = 503
        changed['observations']['vps'][2].update(elapsed_ticks=80, state='different')
        changed['observationsSha256'] = digest(changed['observations'])
        self.assertEqual(self.compare(original, changed).returncode, 1)

    def test_invalid_file_and_help(self):
        result = subprocess.run([sys.executable, '-B', str(SCRIPT), '/no/such/file', '/no/such/file'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertNotIn('/no/such/file', result.stdout + result.stderr)
        help_result = subprocess.run([sys.executable, '-B', str(SCRIPT), '--help'], capture_output=True, text=True)
        self.assertEqual(help_result.returncode, 0)
        for term in ('0', '1', '2', '3'):
            self.assertIn(term, help_result.stdout)
