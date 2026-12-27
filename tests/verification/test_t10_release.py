"""Temporary-directory release model; no deployment services are contacted."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from dataclasses import replace
from unittest import mock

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

    def test_first_release_accepts_omitted_and_explicit_null_previous(self):
        explicit = fixture.FIRST_RELEASE.__dict__.copy()
        omitted = {k: v for k, v in explicit.items() if k != 'previous'}
        for record in (explicit, omitted):
            self.assertEqual(release.decide(record), 'READY_TO_SWITCH')
            self.assertEqual(release.decide(dict(record, observed_active=fixture.CANDIDATE)), 'VERIFY_CANDIDATE')
            self.assertEqual(release.decide(dict(record, observed_active=fixture.UNEXPECTED)), 'RECONCILE_ROUTE')
            self.assertEqual(release.decide(dict(record, event='failed')), 'HOLD_FOR_RECOVERY')


class SimulationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.record = fixture.READY.__dict__.copy()
        self.guards = {key: True for key in release.GUARDS}
        self.evidence = {
            'candidate_stopped': True,
            'candidate_quiescent': True,
            'work_accounted': True,
            'previous_ready': True,
            'previous_compatible': True,
            'route_confirmed': True,
        }

    def test_order_and_success(self):
        result = release.simulate(self.path, self.record, self.guards)
        self.assertEqual(result['outcome'], 'READY_TO_SWITCH')
        self.assertEqual(result['steps'], list(release.STEPS))
        self.assertEqual(json.loads((self.path / 'intent.json').read_text())['state'], 'pending')
        self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)

    def test_first_release_handles_omitted_and_explicit_null_previous(self):
        explicit = fixture.FIRST_RELEASE.__dict__.copy()
        omitted = {k: v for k, v in explicit.items() if k != 'previous'}
        for label, record in (('explicit_null', explicit), ('omitted', omitted)):
            with self.subTest(label=label), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                result = release.simulate(path, record, self.guards)
                self.assertEqual(result['outcome'], 'READY_TO_SWITCH')
                self.assertEqual(result['steps'], list(release.STEPS))
                self.assertEqual(
                    json.loads((path / 'intent.json').read_text()),
                    {'state': 'pending', 'candidate': fixture.CANDIDATE, 'previous': None},
                )
                self.assertEqual((path / 'route').read_text(), fixture.CANDIDATE)
                self.assertEqual(release.rollback(path, record, self.evidence), 'HOLD_FOR_RECOVERY')
                self.assertEqual((path / 'route').read_text(), fixture.CANDIDATE)

    def test_pre_install_refusal_has_no_effects(self):
        self.assertEqual(
            set(release.PRE_INSTALL_GUARDS) | set(release.POST_INSTALL_GUARDS),
            set(release.GUARDS),
        )
        self.assertTrue(set(release.PRE_INSTALL_GUARDS).isdisjoint(release.POST_INSTALL_GUARDS))
        for key in release.PRE_INSTALL_GUARDS:
            with self.subTest(key=key), tempfile.TemporaryDirectory() as folder:
                guards = dict(self.guards, **{key: False})
                result = release.simulate(Path(folder), self.record, guards)
                self.assertEqual(result['outcome'], 'PREREQUISITE_UNAVAILABLE')
                self.assertEqual(result['steps'], [])
                self.assertEqual(list(Path(folder).iterdir()), [])

    def test_post_install_guard_failures_preserve_state_and_block_retry(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            (path / 'route').write_text(fixture.PREVIOUS)
            result = release.simulate(path, self.record, dict(self.guards, migration_phase_safe=False))
            self.assertEqual(result['outcome'], 'HOLD_FOR_RECOVERY')
            self.assertEqual(result['steps'], ['preflight', 'stage', 'install'])
            self.assertTrue((path / 'intent.json').exists())
            self.assertFalse((path / 'migration').exists())
            self.assertEqual((path / 'route').read_text(), fixture.PREVIOUS)
            self.assertEqual(release.simulate(path, self.record, self.guards)['outcome'], 'RECONCILE_ROUTE')

        cases = (
            ('migration_postconditions', False, ['preflight', 'stage', 'install']),
            ('candidate_prepared', False, ['preflight', 'stage', 'install', 'expand']),
            ('candidate_prepared', None, ['preflight', 'stage', 'install', 'expand']),
            ('previous_drained', False, ['preflight', 'stage', 'install', 'expand', 'prepare']),
            ('bundles_verified', False, ['preflight', 'stage', 'install', 'expand', 'prepare', 'fence']),
        )
        for key, value, expected_steps in cases:
            with self.subTest(key=key, value=value), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                (path / 'route').write_text(fixture.PREVIOUS)
                guards = dict(self.guards, **{key: value})
                result = release.simulate(path, self.record, guards)
                self.assertEqual(result['outcome'], 'HOLD_FOR_RECOVERY')
                self.assertEqual(result['steps'], expected_steps)
                self.assertEqual(
                    json.loads((path / 'intent.json').read_text()),
                    {'state': 'pending', 'candidate': fixture.CANDIDATE, 'previous': fixture.PREVIOUS},
                )
                self.assertEqual((path / 'migration').read_text(), 'expanded')
                self.assertEqual((path / 'route').read_text(), fixture.PREVIOUS)
                retry = release.simulate(path, self.record, self.guards)
                self.assertEqual(retry['outcome'], 'RECONCILE_ROUTE')
                self.assertEqual((path / 'route').read_text(), fixture.PREVIOUS)

    def test_existing_route_conflict_refuses_before_install_and_preserves_route(self):
        conflicts = (
            ('replacement_unexpected', self.record, fixture.UNEXPECTED),
            ('replacement_candidate', self.record, fixture.CANDIDATE),
            ('replacement_unrouted', self.record, fixture.UNROUTED),
            ('first_release_unexpected', fixture.FIRST_RELEASE.__dict__.copy(), fixture.UNEXPECTED),
        )
        for label, record, seeded in conflicts:
            with self.subTest(label=label), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                (path / 'route').write_text(seeded)
                result = release.simulate(path, record, self.guards)
                self.assertEqual(result['outcome'], 'RECONCILE_ROUTE')
                self.assertEqual(result['steps'], [])
                self.assertFalse((path / 'intent.json').exists())
                self.assertFalse((path / 'migration').exists())
                self.assertEqual((path / 'route').read_text(), seeded)

        matching = (
            ('replacement_previous', self.record, fixture.PREVIOUS),
            ('first_release_unrouted', fixture.FIRST_RELEASE.__dict__.copy(), fixture.UNROUTED),
        )
        for label, record, seeded in matching:
            with self.subTest(label=label), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                (path / 'route').write_text(seeded)
                result = release.simulate(path, record, self.guards)
                self.assertEqual(result['outcome'], 'READY_TO_SWITCH')
                self.assertEqual((path / 'route').read_text(), fixture.CANDIDATE)

    def test_route_conflict_before_switch_refuses_and_preserves_route(self):
        (self.path / 'route').write_text(fixture.PREVIOUS)
        real_write = release.write

        def drift_after_expand(folder, name, value):
            real_write(folder, name, value)
            if name == 'migration':
                (Path(folder) / 'route').write_text(fixture.UNEXPECTED)

        with mock.patch.object(release, 'write', side_effect=drift_after_expand):
            result = release.simulate(self.path, self.record, self.guards)
        self.assertEqual(result['outcome'], 'RECONCILE_ROUTE')
        self.assertEqual(result['steps'], ['preflight', 'stage', 'install', 'expand', 'prepare', 'fence'])
        self.assertTrue((self.path / 'intent.json').exists())
        self.assertEqual((self.path / 'migration').read_text(), 'expanded')
        self.assertEqual((self.path / 'route').read_text(), fixture.UNEXPECTED)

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
        self.assertFalse(release.ready({'status': 'prepared', 'digest': 'bad', 'compatibility': 'schema-v1'},
                                       'bad', 'schema-v1'))

    def test_recovery_requires_complete_fencing_and_preserves_migration(self):
        release.simulate(self.path, self.record, self.guards)
        for field in self.evidence:
            bad = dict(self.evidence, **{field: False})
            self.assertEqual(release.rollback(self.path, self.record, bad), 'HOLD_FOR_RECOVERY')
            self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)
        self.assertEqual(release.rollback(self.path, self.record, self.evidence), 'ROLL_BACK_BINARY')
        self.assertEqual((self.path / 'route').read_text(), fixture.PREVIOUS)
        self.assertEqual((self.path / 'migration').read_text(), 'expanded')
        self.assertTrue((self.path / 'intent.json').exists())

    def test_rollback_validates_pending_intent_and_preserves_route_on_mismatch(self):
        release.simulate(self.path, self.record, self.guards)
        for label, bad_record in (
            ('wrong_previous', dict(self.record, previous=fixture.UNEXPECTED)),
            ('wrong_candidate', dict(self.record, candidate=fixture.UNEXPECTED)),
            ('same_digest', dict(self.record, previous=fixture.CANDIDATE)),
            ('invalid_previous', dict(self.record, previous='bad')),
            ('null_previous', dict(self.record, previous=None)),
            ('omitted_previous', {k: v for k, v in self.record.items() if k != 'previous'}),
        ):
            with self.subTest(label=label):
                self.assertEqual(release.rollback(self.path, bad_record, self.evidence), 'HOLD_FOR_RECOVERY')
                self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)

        with tempfile.TemporaryDirectory() as folder:
            first_path = Path(folder)
            first_record = fixture.FIRST_RELEASE.__dict__.copy()
            release.simulate(first_path, first_record, self.guards)
            forged = dict(first_record, previous=fixture.UNEXPECTED)
            self.assertEqual(release.rollback(first_path, forged, self.evidence), 'HOLD_FOR_RECOVERY')
            self.assertEqual((first_path / 'route').read_text(), fixture.CANDIDATE)

        bad_intents = (
            ('missing', None),
            ('malformed_json', '{'),
            ('empty_object', '{}'),
            ('non_object', '[]'),
            ('non_pending', json.dumps({'state': 'complete', 'candidate': fixture.CANDIDATE,
                                        'previous': fixture.PREVIOUS})),
            ('extra_field', json.dumps({'state': 'pending', 'candidate': fixture.CANDIDATE,
                                        'previous': fixture.PREVIOUS, 'extra': 1})),
            ('invalid_previous_in_intent', json.dumps({'state': 'pending', 'candidate': fixture.CANDIDATE,
                                                       'previous': 'bad'})),
            ('same_digest_in_intent', json.dumps({'state': 'pending', 'candidate': fixture.CANDIDATE,
                                                  'previous': fixture.CANDIDATE})),
            ('mismatched_previous_in_intent', json.dumps({'state': 'pending', 'candidate': fixture.CANDIDATE,
                                                          'previous': fixture.UNEXPECTED})),
            ('mismatched_candidate_in_intent', json.dumps({'state': 'pending', 'candidate': fixture.UNEXPECTED,
                                                           'previous': fixture.PREVIOUS})),
            ('duplicate_keys_in_intent',
             f'{{"state": "pending", "candidate": "{fixture.CANDIDATE}", '
             f'"previous": "{fixture.UNEXPECTED}", "previous": "{fixture.PREVIOUS}"}}'),
        )
        for label, content in bad_intents:
            with self.subTest(intent=label), tempfile.TemporaryDirectory() as folder:
                path = Path(folder)
                (path / 'route').write_text(fixture.CANDIDATE)
                if content is not None:
                    (path / 'intent.json').write_text(content)
                self.assertEqual(release.rollback(path, self.record, self.evidence), 'HOLD_FOR_RECOVERY')
                self.assertEqual((path / 'route').read_text(), fixture.CANDIDATE)

        with release.lock(self.path):
            self.assertEqual(release.rollback(self.path, self.record, self.evidence), 'LOCKED')
            self.assertEqual((self.path / 'route').read_text(), fixture.CANDIDATE)

        (self.path / 'route').write_text(fixture.UNEXPECTED)
        self.assertEqual(release.rollback(self.path, self.record, self.evidence), 'RECONCILE_ROUTE')
        self.assertEqual((self.path / 'route').read_text(), fixture.UNEXPECTED)
