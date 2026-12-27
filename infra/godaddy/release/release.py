"""Offline T10 release rehearsal. This module does not operate a real deployment."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re

DIGEST = re.compile(r'sha256:[0-9a-f]{64}\Z')
PRE_INSTALL_GUARDS = (
    'build_verified',
    'target_verified',
    'recovery_cut_verified',
    'staging_pair_verified',
    'tls_verified',
    'configuration_valid',
)
POST_INSTALL_GUARDS = (
    'migration_phase_safe',
    'migration_postconditions',
    'candidate_prepared',
    'previous_drained',
    'bundles_verified',
)
GUARDS = (
    'build_verified', 'target_verified', 'recovery_cut_verified', 'staging_pair_verified',
    'configuration_valid', 'migration_phase_safe', 'migration_postconditions',
    'candidate_prepared', 'previous_drained', 'bundles_verified', 'tls_verified',
)
STEPS = ('preflight', 'stage', 'install', 'expand', 'prepare', 'fence', 'switch')


def _valid_digest(value):
    return isinstance(value, str) and bool(DIGEST.fullmatch(value))


def _load_unique_json(text):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('duplicate key')
            result[key] = value
        return result

    return json.loads(text, object_pairs_hook=unique)


def _read_route(folder, observed):
    route = folder / 'route'
    if not os.path.lexists(route):
        return observed
    if route.is_symlink() or not route.is_file():
        return None
    try:
        return route.read_text()
    except (OSError, UnicodeDecodeError):
        return None


def _read_intent(folder):
    intent_path = folder / 'intent.json'
    if intent_path.is_symlink() or not intent_path.is_file():
        return None
    try:
        intent = _load_unique_json(intent_path.read_text())
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(intent, dict) or set(intent) != {'state', 'candidate', 'previous'}:
        return None
    if intent['state'] != 'pending':
        return None
    candidate = intent['candidate']
    previous = intent['previous']
    if not _valid_digest(candidate):
        return None
    if previous is not None and (not _valid_digest(previous) or previous == candidate):
        return None
    return intent


def decide(p):
    """T10 v1 decision table over synthetic observations, not verified receipts."""
    if not isinstance(p, dict):
        return 'CONFIG_INVALID'
    previous = p.get('previous')
    candidate = p.get('candidate')
    if (type(p.get('version')) is not int or p['version'] != 1
            or p.get('environment') not in ('staging', 'production')
            or p.get('event') not in ('promote', 'interrupted', 'failed')
            or candidate == previous
            or not _valid_digest(candidate)
            or (previous is not None and not _valid_digest(previous))):
        return 'CONFIG_INVALID'
    observed = p.get('observed_active')
    expected = 'unrouted' if previous is None else previous
    if observed not in (expected, candidate):
        return 'RECONCILE_ROUTE'
    if p['event'] in ('interrupted', 'failed'):
        if previous is None or p.get('compatible_previous') is not True or p.get('previous_ready') is not True:
            return 'HOLD_FOR_RECOVERY'
        return 'KEEP_PREVIOUS' if observed == previous else 'ROLL_BACK_BINARY'
    if observed == candidate:
        return 'VERIFY_CANDIDATE'
    if (p.get('verified_recovery_cut') is not True or p.get('pre_switch_ready') is not True
            or (previous is not None and p.get('compatible_previous') is not True)
            or (p['environment'] == 'production' and p.get('staging_pass') != candidate)):
        return 'PREREQUISITE_UNAVAILABLE'
    return 'READY_TO_SWITCH'


def ready(body, digest, compatibility):
    return (isinstance(body, dict) and set(body) == {'status', 'digest', 'compatibility'}
            and _valid_digest(digest) and isinstance(compatibility, str) and bool(compatibility)
            and body['status'] == 'prepared' and body['digest'] == digest
            and body['compatibility'] == compatibility)


@contextmanager
def lock(folder):
    # A stable lock inode must never be unlinked while contenders may exist.
    fd = os.open(Path(folder) / '.lock', os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def write(folder, name, value):
    folder = Path(folder)
    target = folder / name
    temp = folder / (name + '.tmp')
    with temp.open('w') as stream:
        stream.write(value)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, target)
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def simulate(folder, record, guards, fail_at=None):
    """Exercise ordering in a disposable folder; never controls actual services."""
    outcome = decide(record)
    if outcome != 'READY_TO_SWITCH':
        return {'outcome': outcome, 'steps': []}
    if not isinstance(guards, dict) or set(guards) != set(GUARDS):
        return {'outcome': 'PREREQUISITE_UNAVAILABLE', 'steps': []}
    if any(guards[k] is not True for k in PRE_INSTALL_GUARDS):
        return {'outcome': 'PREREQUISITE_UNAVAILABLE', 'steps': []}
    candidate = record['candidate']
    previous = record.get('previous')
    observed = record.get('observed_active')
    expected_route = 'unrouted' if previous is None else previous
    folder = Path(folder)
    try:
        with lock(folder):
            if os.path.lexists(folder / 'intent.json'):
                return {'outcome': 'RECONCILE_ROUTE', 'steps': []}
            if _read_route(folder, observed) != expected_route:
                return {'outcome': 'RECONCILE_ROUTE', 'steps': []}
            steps = []
            for step in STEPS:
                if step == fail_at:
                    return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                if step == 'install':
                    write(folder, 'intent.json', json.dumps({'state': 'pending', 'candidate': candidate,
                                                              'previous': previous}))
                elif step == 'expand':
                    if guards['migration_phase_safe'] is not True:
                        return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                    write(folder, 'migration', 'expanded')
                    if guards['migration_postconditions'] is not True:
                        return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                elif step == 'prepare':
                    if guards['candidate_prepared'] is not True:
                        return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                elif step == 'fence':
                    if guards['previous_drained'] is not True:
                        return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                elif step == 'switch':
                    if _read_route(folder, observed) != expected_route:
                        return {'outcome': 'RECONCILE_ROUTE', 'steps': steps}
                    if guards['bundles_verified'] is not True:
                        return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                    write(folder, 'route', candidate)
                steps.append(step)
            return {'outcome': 'READY_TO_SWITCH', 'steps': steps}
    except BlockingIOError:
        return {'outcome': 'LOCKED', 'steps': []}


def rollback(folder, record, evidence):
    """Simulate only binary route restoration; leave intent pending and data untouched."""
    required = {'candidate_stopped', 'candidate_quiescent', 'work_accounted',
                'previous_ready', 'previous_compatible', 'route_confirmed'}
    if not isinstance(record, dict) or not isinstance(evidence, dict):
        return 'HOLD_FOR_RECOVERY'
    candidate = record.get('candidate')
    previous = record.get('previous')
    if (not _valid_digest(candidate) or not _valid_digest(previous) or candidate == previous
            or set(evidence) != required
            or any(evidence.get(key) is not True for key in required)):
        return 'HOLD_FOR_RECOVERY'
    folder = Path(folder)
    try:
        with lock(folder):
            intent = _read_intent(folder)
            if (intent is None or intent['previous'] is None
                    or intent['candidate'] != candidate or intent['previous'] != previous):
                return 'HOLD_FOR_RECOVERY'
            route = folder / 'route'
            if route.is_symlink() or not route.is_file():
                return 'HOLD_FOR_RECOVERY'
            try:
                active = route.read_text()
            except (OSError, UnicodeDecodeError):
                return 'HOLD_FOR_RECOVERY'
            if active != intent['candidate']:
                return 'RECONCILE_ROUTE'
            write(folder, 'route', intent['previous'])
            return 'ROLL_BACK_BINARY'
    except BlockingIOError:
        return 'LOCKED'
