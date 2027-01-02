"""Verify ordered synthetic restore-isolation observations; never performs restore I/O."""

from dataclasses import dataclass


MAX_EVENTS = 512
MAX_TEXT = 256
GUARDS = ('source_sql', 'production_sql', 'source_assets', 'production_assets')
ROLES = ('sql', 'assets')
PROTECTED = ('source', 'production')


@dataclass(frozen=True)
class Verdict:
    status: str
    reasons: tuple[str, ...]
    work_started: bool
    restore_writes: int


def _name(value):
    return type(value) is str and 0 < len(value) <= MAX_TEXT


def _shape(value, keys):
    return type(value) is dict and set(value) == set(keys)


def _event_shape(event):
    common = {'kind', 'trial'}
    fields = {
        'authorize_destination': {'destination', 'authorized', 'fresh'},
        'marker': {'subject', 'value'},
        'credential_check': {'role', 'credential', 'target', 'separate'},
        'routing': {'route', 'enabled'},
        'isolation_probe': {'target', 'target_role', 'peer', 'operation', 'result'},
        'guard_check': {'guard', 'value', 'passed'},
        'artifact_read': {'artifact'},
        'restore_write': {'target', 'operation'},
        'interrupted': {'stage'},
    }
    kind = event.get('kind') if type(event) is dict else None
    if type(kind) is not str:
        return False
    return kind in fields and _shape(event, common | fields[kind])


def verify(trace):
    """Return a bounded verdict for one synthetic trial trace.

    A passing verdict means only that the recorded isolation preflight control
    was complete and ordered. It never authorizes artifact access or restore.
    """
    if not _shape(trace, {'trial', 'destination', 'source', 'credentials', 'guards', 'events'}):
        raise ValueError('invalid trace shape')
    trial = trace['trial']
    destination, source = trace['destination'], trace['source']
    credentials, guards, events = trace['credentials'], trace['guards'], trace['events']
    if (not _name(trial) or not _shape(destination, {'id', 'marker'})
            or not _shape(source, {'id', 'marker'})
            or not _shape(credentials, {'recovery', 'serving'})
            or not _shape(guards, set(GUARDS))
            or not _shape(credentials['recovery'], set(ROLES))
            or not _shape(credentials['serving'], set(ROLES))
            or type(events) is not list or len(events) > MAX_EVENTS):
        raise ValueError('invalid trial fields')
    if (not all(_name(v) for v in (*destination.values(), *source.values(), *guards.values()))
            or destination['id'] == source['id']
            or not all(_name(v) for side in credentials.values() for v in side.values())):
        raise ValueError('invalid trial fields')
    if any(not _event_shape(event) for event in events):
        raise ValueError('invalid event')

    reasons = []
    seen = {kind: [] for kind in ('authorize_destination', 'credential_check', 'routing',
                                    'isolation_probe', 'guard_check')}
    work_index = next((i for i, e in enumerate(events)
                       if e['kind'] in ('artifact_read', 'restore_write')), None)
    writes = sum(e['kind'] == 'restore_write' for e in events)
    interrupted = any(e['kind'] == 'interrupted' for e in events)
    if any(e['trial'] != trial for e in events):
        reasons.append('wrong_trial')
    if interrupted:
        reasons.append('interrupted')
    if work_index is not None:
        reasons.append('work_started')
    if writes:
        reasons.append('restore_writes_observed')

    for i, event in enumerate(events):
        kind = event['kind']
        if kind in seen:
            seen[kind].append((i, event))
        if kind == 'marker':
            if event['subject'] == 'destination' and event['value'] != destination['marker']:
                reasons.append('destination_marker_mismatch')
            elif event['subject'] == 'source' and event['value'] != source['marker']:
                reasons.append('source_marker_changed')
            elif event['subject'] in GUARDS and event['value'] != guards[event['subject']]:
                reasons.append('guard_marker_mismatch')
            elif event['subject'] not in ('destination', 'source', *GUARDS):
                reasons.append('unknown_marker_subject')
        elif kind == 'authorize_destination':
            if (event['destination'] != destination['id'] or event['authorized'] is not True
                    or event['fresh'] is not True):
                reasons.append('destination_not_fresh_and_authorized')
        elif kind == 'credential_check':
            role = event['role']
            if (role not in ROLES or event['target'] != destination['id'] or role not in credentials['recovery']
                    or event['credential'] != credentials['recovery'].get(role)
                    or event['credential'] == credentials['serving'].get(role)
                    or event['separate'] is not True):
                reasons.append('credential_separation_failed')
            if work_index is not None and i > work_index:
                reasons.append('credential_check_after_work')
        elif kind == 'routing':
            if event['route'] not in ('production', 'isolated_client') or event['enabled'] is not False:
                reasons.append('routing_not_disabled')
        elif kind == 'isolation_probe':
            if (event['target'] != destination['id'] or event['target_role'] not in ROLES
                    or event['peer'] not in PROTECTED
                    or event['operation'] not in ('read', 'write') or event['result'] != 'denied'):
                reasons.append('isolation_probe_failed')
        elif kind == 'guard_check':
            guard = event['guard']
            if guard not in GUARDS or event['value'] != guards.get(guard):
                reasons.append('guard_marker_mismatch')
            if event['passed'] is not True:
                reasons.append('guard_check_failed')
                if work_index is not None and i > work_index:
                    reasons.append('guard_failure_observed_after_work')

    expected_counts = {
        'authorize_destination': 1,
        'credential_check': len(ROLES),
        'routing': 2,
        'isolation_probe': len(PROTECTED) * len(ROLES) * 2,
        'guard_check': len(GUARDS),
    }
    for kind, count in expected_counts.items():
        if len(seen[kind]) != count:
            reasons.append('missing_or_repeated_' + kind)

    # All evidence that makes the decision must precede the first artifact or
    # mutation. The probes are permitted observations and are not restore writes.
    boundary = work_index if work_index is not None else len(events)
    if any(i >= boundary for kind in seen for i, _ in seen[kind]):
        reasons.append('preflight_evidence_after_work')

    expected_probes = {(peer, role, operation) for peer in PROTECTED for role in ROLES
                       for operation in ('read', 'write')}
    probes = {(e['peer'], e['target_role'], e['operation'])
              for _, e in seen['isolation_probe']
              if (e['peer'] in PROTECTED and e['target_role'] in ROLES
                  and e['operation'] in ('read', 'write'))}
    if probes != expected_probes:
        reasons.append('isolation_probe_coverage_incomplete')
    if {e['route'] for _, e in seen['routing'] if e['route'] in ('production', 'isolated_client')} != {
            'production', 'isolated_client'}:
        reasons.append('routing_observation_coverage_incomplete')

    for role in ROLES:
        checks = [e for _, e in seen['credential_check'] if e['role'] == role]
        if len(checks) != 1:
            reasons.append('credential_check_missing_or_repeated')
    observed_guards = [e['guard'] for _, e in seen['guard_check']]
    if set(observed_guards) != set(GUARDS) or len(observed_guards) != len(GUARDS):
        reasons.append('guard_check_coverage_incomplete')
    marker_subjects = [e['subject'] for e in events if e['kind'] == 'marker']
    if marker_subjects.count('destination') != 1 or marker_subjects.count('source') != 1:
        reasons.append('destination_or_source_marker_missing_or_repeated')
    if any(marker_subjects.count(guard) != 1 for guard in GUARDS):
        reasons.append('guard_baseline_missing_or_repeated')
    # Stable reason ordering makes receipts deterministic.
    reasons = tuple(dict.fromkeys(reasons))
    if not reasons:
        return Verdict('isolated_control', (), False, 0)
    status = 'work_started' if work_index is not None else 'denied_preflight'
    return Verdict(status, reasons, work_index is not None, writes)
