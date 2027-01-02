import copy
import unittest

from scripts.verification.t11_restore_preflight import GUARDS, ROLES, verify


TRIAL = 'trial-7'
DESTINATION = {'id': 'throwaway-7', 'marker': 'positive-destination-marker'}
SOURCE = {'id': 'source-7', 'marker': 'independent-source-marker'}
CREDENTIALS = {
    'recovery': {'sql': 'recovery-sql-credential', 'assets': 'recovery-assets-credential'},
    'serving': {'sql': 'serving-sql-credential', 'assets': 'serving-assets-credential'},
}
GUARD_MARKERS = {
    'source_sql': 'source-sql-guard',
    'production_sql': 'production-sql-guard',
    'source_assets': 'source-assets-guard',
    'production_assets': 'production-assets-guard',
}


def event(kind, **fields):
    return {'kind': kind, 'trial': TRIAL, **fields}


def control_trace():
    events = [
        event('authorize_destination', destination=DESTINATION['id'], authorized=True, fresh=True),
        event('marker', subject='destination', value=DESTINATION['marker']),
        event('marker', subject='source', value=SOURCE['marker']),
    ]
    events += [event('marker', subject=guard, value=GUARD_MARKERS[guard]) for guard in GUARDS]
    events += [event('credential_check', role=role, credential=CREDENTIALS['recovery'][role],
                     target=DESTINATION['id'], separate=True) for role in ROLES]
    events += [event('routing', route=route, enabled=False)
               for route in ('production', 'isolated_client')]
    events += [event('isolation_probe', target=DESTINATION['id'], target_role=role,
                     peer=peer, operation=operation, result='denied')
               for peer in ('source', 'production') for role in ROLES
               for operation in ('read', 'write')]
    events += [event('guard_check', guard=guard, value=GUARD_MARKERS[guard], passed=True)
               for guard in GUARDS]
    return {
        'trial': TRIAL,
        'destination': DESTINATION.copy(),
        'source': SOURCE.copy(),
        'credentials': copy.deepcopy(CREDENTIALS),
        'guards': GUARD_MARKERS.copy(),
        'events': events,
    }


class RestorePreflightTests(unittest.TestCase):
    def test_isolated_control_allows_only_the_recorded_probe(self):
        trace = control_trace()
        result = verify(trace)
        self.assertEqual(result.status, 'isolated_control')
        self.assertEqual(result.reasons, ())
        self.assertFalse(result.work_started)
        self.assertEqual(result.restore_writes, 0)

    def test_reused_destination_is_denied(self):
        trace = control_trace()
        trace['events'][0]['fresh'] = False
        result = verify(trace)
        self.assertIn('destination_not_fresh_and_authorized', result.reasons)
        self.assertEqual(result.restore_writes, 0)

    def test_changed_source_marker_is_denied(self):
        trace = control_trace()
        next(e for e in trace['events'] if e['kind'] == 'marker' and e['subject'] == 'source')['value'] = 'changed'
        result = verify(trace)
        self.assertIn('source_marker_changed', result.reasons)

    def test_wrong_trial_cannot_be_joined_to_this_control(self):
        trace = control_trace()
        trace['events'][-1]['trial'] = 'another-trial'
        self.assertIn('wrong_trial', verify(trace).reasons)

    def test_late_credential_check_is_denied(self):
        trace = control_trace()
        credential = next(e for e in trace['events'] if e['kind'] == 'credential_check')
        trace['events'].remove(credential)
        trace['events'].append(credential)
        trace['events'].insert(2, event('artifact_read', artifact='synthetic-marker'))
        result = verify(trace)
        self.assertIn('credential_check_after_work', result.reasons)
        self.assertIn('preflight_evidence_after_work', result.reasons)

    def test_failed_guard_seen_after_work_is_reported_and_denied(self):
        trace = control_trace()
        guard = next(e for e in trace['events'] if e['kind'] == 'guard_check')
        trace['events'].remove(guard)
        trace['events'].insert(10, event('artifact_read', artifact='synthetic-marker'))
        guard['passed'] = False
        trace['events'].append(guard)
        result = verify(trace)
        self.assertIn('guard_check_failed', result.reasons)
        self.assertIn('guard_failure_observed_after_work', result.reasons)
        self.assertTrue(result.work_started)

    def test_preflight_denial_has_no_restore_writes(self):
        trace = control_trace()
        trace['events'][0]['destination'] = 'reused-target'
        result = verify(trace)
        self.assertEqual(result.status, 'denied_preflight')
        self.assertFalse(result.work_started)
        self.assertEqual(result.restore_writes, 0)

    def test_interrupted_trace_is_incomplete(self):
        trace = control_trace()
        trace['events'].pop()
        trace['events'].append(event('interrupted', stage='guard verification'))
        result = verify(trace)
        self.assertIn('interrupted', result.reasons)
        self.assertIn('missing_or_repeated_guard_check', result.reasons)

    def test_restore_write_is_distinct_from_probe_and_counted(self):
        trace = control_trace()
        trace['events'].append(event('restore_write', target=DESTINATION['id'], operation='import'))
        result = verify(trace)
        self.assertEqual(result.status, 'work_started')
        self.assertIn('work_started', result.reasons)
        self.assertIn('restore_writes_observed', result.reasons)
        self.assertEqual(result.restore_writes, 1)

    def test_repeated_routing_observation_cannot_replace_missing_route(self):
        trace = control_trace()
        isolated = next(e for e in trace['events'] if e['kind'] == 'routing'
                        and e['route'] == 'isolated_client')
        isolated['route'] = 'production'
        result = verify(trace)
        self.assertIn('routing_observation_coverage_incomplete', result.reasons)

    def test_unhashable_probe_fields_fail_closed(self):
        trace = control_trace()
        probe = next(e for e in trace['events'] if e['kind'] == 'isolation_probe')
        probe['peer'] = ['source']
        result = verify(trace)
        self.assertIn('isolation_probe_failed', result.reasons)

    def test_trace_is_not_mutated_and_malformed_input_fails_closed(self):
        trace = control_trace()
        original = copy.deepcopy(trace)
        verify(trace)
        self.assertEqual(trace, original)
        with self.assertRaises(ValueError):
            verify({'trial': TRIAL})


if __name__ == '__main__':
    unittest.main()
