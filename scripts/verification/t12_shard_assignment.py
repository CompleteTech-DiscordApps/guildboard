"""Build deterministic environment-aware assignments for audited T12 cases."""

import math
from collections.abc import Mapping
from operator import itemgetter

from scripts.verification.t12_case_accounting import account_cases
from scripts.verification.t12_case_shards import MAX_CASES, MAX_WORKERS

KEY_FIELDS = ("row", "environment", "gate", "case")
case_key = itemgetter(*KEY_FIELDS)
WORKER_FIELDS = {"workerId", "environments"}
DURATION_FIELDS = set(KEY_FIELDS) | {"estimatedSeconds"}


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _identity(value, message):
    _require(isinstance(value, str) and 0 < len(value) <= 128, message)
    return value


def _key(record, message):
    _require(isinstance(record, Mapping) and set(record) == set(KEY_FIELDS), message)
    values = case_key(record)
    _require(all(isinstance(part, str) and part for part in values), message)
    return values


def _record(key):
    return dict(zip(KEY_FIELDS, key))


def build_manifest(report, candidate_sha, run_id, workers, estimated_durations):
    """Assign audited case keys to eligible workers using stable LPT balancing.

    ``estimated_durations`` contains one record per audited case with the four
    key fields and a nonnegative finite ``estimatedSeconds`` value. Workers
    declare the environments they can run. Every result includes the merger's
    manifest plus explicit readiness and any work that lacked an eligible worker.
    """
    candidate_sha = _identity(candidate_sha, "invalid candidate SHA")
    run_id = _identity(run_id, "invalid run ID")
    cases = account_cases(report, [], candidate_sha=candidate_sha, run_id=run_id)["pending"]
    return _assign_cases(cases, candidate_sha, run_id, workers, estimated_durations)


def _assign_cases(cases, candidate_sha, run_id, workers, estimated_durations, *, omitted=()):
    """Schedule an audited partition from case accounting or the rerun selector."""
    _require(len(cases) + len(omitted) <= MAX_CASES, "oversized audited case set")
    requested = {case_key(item) for item in cases}
    omitted_keys = {case_key(item) for item in omitted}

    _require(isinstance(workers, list) and len(workers) <= MAX_WORKERS,
             "invalid or oversized workers")
    eligible = {}
    for raw_worker in workers:
        _require(isinstance(raw_worker, Mapping) and set(raw_worker) == WORKER_FIELDS,
                 "invalid worker record")
        worker_id = _identity(raw_worker["workerId"], "invalid worker ID")
        _require(worker_id not in eligible, "duplicate worker ID")
        environments = raw_worker["environments"]
        _require(isinstance(environments, list) and environments,
                 "invalid worker environments")
        _require(all(isinstance(item, str) and item for item in environments),
                 "invalid worker environments")
        _require(len(environments) == len(set(environments)), "duplicate worker environment")
        eligible[worker_id] = set(environments)

    _require(isinstance(estimated_durations, list), "invalid estimated durations")
    _require(len(estimated_durations) <= MAX_CASES, "oversized estimated durations")
    durations = {}
    for raw_duration in estimated_durations:
        _require(isinstance(raw_duration, Mapping) and set(raw_duration) == DURATION_FIELDS,
                 "invalid estimated duration record")
        key = _key({field: raw_duration[field] for field in KEY_FIELDS},
                   "invalid estimated duration key")
        _require(key in requested or key in omitted_keys, "estimated duration is not in audited matrix")
        value = raw_duration["estimatedSeconds"]
        finite_number = (
            isinstance(value, int) and not isinstance(value, bool)
            or isinstance(value, float) and math.isfinite(value)
        )
        _require(finite_number and value >= 0,
                 "invalid estimated duration")
        _require(key not in durations, "duplicate estimated duration")
        durations[key] = value
    _require(requested <= durations.keys(), "estimated durations do not cover audited matrix")

    worker_totals = {worker_id: 0 for worker_id in eligible}
    worker_cases = {worker_id: [] for worker_id in eligible}
    unassignable = []
    for key in sorted(requested, key=lambda item: (-durations[item], item)):
        options = [worker_id for worker_id, envs in eligible.items() if key[1] in envs]
        if not options:
            unassignable.append(_record(key))
            continue
        worker_id = min(options, key=lambda item: (worker_totals[item], item))
        worker_cases[worker_id].append(key)
        worker_totals[worker_id] += durations[key]

    assignments = [
        {"workerId": worker_id,
         "cases": [_record(key) for key in sorted(worker_cases[worker_id])]}
        for worker_id in sorted(worker_cases)
    ]
    manifest = {"candidateSha": candidate_sha, "runId": run_id, "assignments": assignments}
    unassignable.sort(key=case_key)
    return {"manifest": manifest, "ready": not unassignable, "unassignable": unassignable}
