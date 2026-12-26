"""Offline T10 release rehearsal. This module does not operate a real deployment."""
import fcntl
import json
import os
from pathlib import Path
import re
from contextlib import contextmanager

DIGEST = re.compile(r'sha256:[0-9a-f]{64}\Z')
GUARDS = ('build_verified', 'target_verified', 'recovery_cut_verified', 'staging_pair_verified',
          'configuration_valid', 'migration_phase_safe', 'migration_postconditions',
          'candidate_prepared', 'previous_drained', 'bundles_verified', 'tls_verified')
STEPS = ('preflight', 'stage', 'install', 'expand', 'prepare', 'fence', 'switch')


def decide(p):
    """T10 v1 decision table over synthetic observations, not verified receipts."""
    previous = p.get('previous')
    candidate = p.get('candidate')
    if (type(p.get('version')) is not int or p['version'] != 1
            or p.get('environment') not in ('staging', 'production')
            or p.get('event') not in ('promote', 'interrupted', 'failed')
            or candidate == previous
            or not all(isinstance(d, str) and DIGEST.fullmatch(d)
                       for d in ((candidate,) if previous is None else (candidate, previous)))):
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
            and body['status'] == 'prepared' and body['digest'] == digest
            and body['compatibility'] == compatibility)


@contextmanager
def lock(folder):
    # A stable lock inode must never be unlinked while contenders may exist.
    fd = os.open(folder / '.lock', os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def write(folder, name, value):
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
    if set(guards) != set(GUARDS) or any(guards.get(k) is not True for k in GUARDS):
        return {'outcome': 'PREREQUISITE_UNAVAILABLE', 'steps': []}
    folder = Path(folder)
    try:
        with lock(folder):
            if (folder / 'intent.json').exists():
                return {'outcome': 'RECONCILE_ROUTE', 'steps': []}
            steps = []
            for step in STEPS:
                if step == fail_at:
                    return {'outcome': 'HOLD_FOR_RECOVERY', 'steps': steps}
                if step == 'install':
                    write(folder, 'intent.json', json.dumps({'state': 'pending', 'candidate': record['candidate'],
                                                              'previous': record['previous']}))
                if step == 'expand':
                    write(folder, 'migration', 'expanded')
                if step == 'switch':
                    write(folder, 'route', record['candidate'])
                steps.append(step)
            return {'outcome': 'READY_TO_SWITCH', 'steps': steps}
    except BlockingIOError:
        return {'outcome': 'LOCKED', 'steps': []}


def rollback(folder, record, evidence):
    """Simulate only binary route restoration; leave intent pending and data untouched."""
    required = {'candidate_stopped', 'candidate_quiescent', 'work_accounted',
                'previous_ready', 'previous_compatible', 'route_confirmed'}
    if (record.get('previous') is None or set(evidence) != required
            or any(evidence.get(key) is not True for key in required)):
        return 'HOLD_FOR_RECOVERY'
    folder = Path(folder)
    try:
        with lock(folder):
            if not (folder / 'intent.json').is_file() or not (folder / 'route').is_file():
                return 'HOLD_FOR_RECOVERY'
            if (folder / 'route').read_text() != record.get('candidate'):
                return 'RECONCILE_ROUTE'
            write(folder, 'route', record['previous'])
            return 'ROLL_BACK_BINARY'
    except BlockingIOError:
        return 'LOCKED'
