"""Temporary-directory release model; no deployment services are contacted."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from dataclasses import replace

ROOT = Path(__file__).resolve().parents[2]
def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module

fixture = load('t10_contract_fixture', ROOT / 'tests/research/test_t10_deployment_contract.py')
release = load('release_model', ROOT / 'infra/godaddy/release/release.py')


class DecisionTests(unittest.TestCase):
    def test_contract_matrix(self):
        base = fixture.READY
        for event in ('promote', 'failed', 'interrupted', 'bad'):
            for previous in (fixture.PREVIOUS, None, 'bad'):
                for route in (fixture.PREVIOUS, fixture.CANDIDATE, fixture.UNROUTED, None):
                    for compatible in (True, False, None):
                        for ready in (True, False, None):
                            record = replace(base, event=event, previous=previous, observed_active=route,
                                             compatible_previous=compatible, previous_ready=ready)
                            self.assertEqual(release.decide(record.__dict__), fixture.decide_promotion(record))

    def test_prerequisites_and_invalid_fields(self):
        for field, values in {'version': (2, True), 'candidate': ('bad', fixture.PREVIOUS),
                              'environment': ('development',), 'staging_pass': (None, fixture.PREVIOUS),
                              'verified_recovery_cut': (False, None), 'pre_switch_ready': (False, None)}.items():
            for value in values:
                record = replace(fixture.READY, **{field: value})
                self.assertEqual(release.decide(record.__dict__), fixture.decide_promotion(record))


class SimulationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.record = fixture.READY.__dict__.copy()
        self.guards = {key: True for key in release.GUARDS}

    def test_order_and_success(self):
        result = release.simulate(self.path, self.record, self.guards)
        self.assertEqual(result['outcome'], 'READY_TO_SWITCH')
        self.assertEqual(result['steps'], list(release.STEPS))
        self.assertEqual(json.loads((self.path / 'intent.json').read_text())['state'], 'pending')
        self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)

    def test_refusal_has_no_effects(self):
        for key in release.GUARDS:
            with self.subTest(key=key), tempfile.TemporaryDirectory() as folder:
                guards = dict(self.guards, **{key: False})
                result = release.simulate(Path(folder), self.record, guards)
                self.assertEqual(result['outcome'], 'PREREQUISITE_UNAVAILABLE')
                self.assertEqual(list(Path(folder).iterdir()), [])

    def test_lock_and_interrupted_intent_refuse(self):
        with release.lock(self.path):
            self.assertEqual(release.simulate(self.path, self.record, self.guards)['outcome'], 'LOCKED')
        (self.path / 'intent.json').write_text('{}')
        self.assertEqual(release.simulate(self.path, self.record, self.guards)['outcome'], 'RECONCILE_ROUTE')
        self.assertFalse((self.path / 'route').exists())

    def test_failure_preserves_intent_and_schema(self):
        result = release.simulate(self.path, self.record, self.guards, fail_at='switch')
        self.assertEqual(result['outcome'], 'HOLD_FOR_RECOVERY')
        self.assertTrue((self.path / 'intent.json').exists())
        self.assertEqual((self.path / 'migration').read_text(), 'expanded')
        self.assertFalse((self.path / 'route').exists())
        self.assertEqual(release.simulate(self.path, self.record, self.guards)['outcome'], 'RECONCILE_ROUTE')

    def test_health_must_match_digest_schema_and_closed_admission(self):
        good = {'status': 'prepared', 'digest': fixture.CANDIDATE, 'compatibility': 'schema-v1'}
        self.assertTrue(release.ready(good, fixture.CANDIDATE, 'schema-v1'))
        for changes in ({'status': 'ready'}, {'status': 'unavailable'}, {'digest': fixture.PREVIOUS},
                        {'compatibility': 'other'}, {'extra': 'secret'}):
            self.assertFalse(release.ready(dict(good, **changes), fixture.CANDIDATE, 'schema-v1'))

    def test_recovery_requires_complete_fencing_and_preserves_migration(self):
        release.simulate(self.path, self.record, self.guards)
        evidence = {'candidate_stopped': True, 'candidate_quiescent': True, 'work_accounted': True,
                    'previous_ready': True, 'previous_compatible': True, 'route_confirmed': True}
        for field in evidence:
            bad = dict(evidence, **{field: False})
            self.assertEqual(release.rollback(self.path, self.record, bad), 'HOLD_FOR_RECOVERY')
            self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)
        self.assertEqual(release.rollback(self.path, self.record, evidence), 'ROLL_BACK_BINARY')
        self.assertEqual((self.path / 'route').read_text(), fixture.PREVIOUS)
        self.assertEqual((self.path / 'migration').read_text(), 'expanded')
        self.assertTrue((self.path / 'intent.json').exists())
