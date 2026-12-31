"""Merge bounded worker results against an audited T12 matrix report."""
from collections.abc import Mapping

from scripts.verification.t12_case_accounting import account_cases

MAX_WORKERS = 256
MAX_CASES = 16_384
KEY_FIELDS = {"row", "environment", "gate", "case"}
MANIFEST_FIELDS = {"candidateSha", "runId", "assignments"}
ASSIGNMENT_FIELDS = {"workerId", "cases"}
WORKER_FIELDS = {"workerId", "candidateSha", "runId", "observations"}
OBSERVATION_FIELDS = KEY_FIELDS | {"outcome"}


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _mapping(value, fields, message):
    _require(isinstance(value, Mapping) and set(value) == fields, message)
    return value


def _identity(value, message):
    _require(isinstance(value, str) and 0 < len(value) <= 128, message)
    return value


def _key(value, message):
    item = _mapping(value, KEY_FIELDS, message)
    values = tuple(item[field] for field in ("row", "environment", "gate", "case"))
    _require(all(isinstance(part, str) and part for part in values), message)
    return values


def _record(key):
    return dict(zip(("row", "environment", "gate", "case"), key))


def merge_case_shards(report, manifest, worker_outputs):
    """Merge observations without changing audited case definitions or release credit.

    The caller supplies a report returned by the audited regression-matrix path.
    Shards are bound to one candidate SHA and run ID. Missing assignments remain
    pending; missing, empty, partial and complete shards stay distinct.
    """
    manifest = _mapping(manifest, MANIFEST_FIELDS, "invalid shard manifest")
    candidate_sha = _identity(manifest["candidateSha"], "invalid candidate SHA")
    run_id = _identity(manifest["runId"], "invalid run ID")
    assignments = manifest["assignments"]
    _require(isinstance(assignments, list) and len(assignments) <= MAX_WORKERS,
             "invalid or oversized shard assignments")

    expected_accounting = account_cases(report, [], candidate_sha=candidate_sha, run_id=run_id)
    expected = {tuple(item[field] for field in ("row", "environment", "gate", "case"))
                for item in expected_accounting["pending"]}
    _require(len(expected) <= MAX_CASES, "oversized audited case set")

    owner_by_key = {}
    assigned_by_worker = {}
    for raw_assignment in assignments:
        assignment = _mapping(raw_assignment, ASSIGNMENT_FIELDS, "invalid shard assignment")
        worker_id = _identity(assignment["workerId"], "invalid worker ID")
        _require(worker_id not in assigned_by_worker, "duplicate worker assignment")
        cases = assignment["cases"]
        _require(isinstance(cases, list), "invalid worker case assignment")
        keys = []
        for raw_key in cases:
            key = _key(raw_key, "invalid assigned case key")
            _require(key in expected, "assignment is not in audited matrix")
            _require(key not in owner_by_key, "overlapping ownership")
            owner_by_key[key] = worker_id
            keys.append(key)
            _require(len(owner_by_key) <= MAX_CASES, "oversized case assignments")
        assigned_by_worker[worker_id] = tuple(keys)

    _require(isinstance(worker_outputs, list) and len(worker_outputs) <= MAX_WORKERS,
             "invalid or oversized worker outputs")
    submitted = {}
    observations = []
    for raw_worker in worker_outputs:
        worker = _mapping(raw_worker, WORKER_FIELDS, "invalid worker output")
        worker_id = _identity(worker["workerId"], "invalid worker ID")
        _require(worker_id in assigned_by_worker, "worker has no manifest assignment")
        _require(worker_id not in submitted, "duplicate worker submission")
        _require(worker["candidateSha"] == candidate_sha and worker["runId"] == run_id,
                 "worker identity mismatch")
        items = worker["observations"]
        _require(isinstance(items, list), "invalid worker observations")
        submitted[worker_id] = len(items)
        for raw_observation in items:
            item = _mapping(raw_observation, OBSERVATION_FIELDS, "invalid worker observation")
            _require(isinstance(item["outcome"], str) and item["outcome"] in {"pass", "fail"},
                     "invalid worker outcome")
            key = _key({field: item[field] for field in KEY_FIELDS}, "invalid worker result key")
            _require(key in expected, "worker result is not in audited matrix")
            _require(owner_by_key.get(key) == worker_id, "worker result is not assigned to that worker")
            observations.append({"candidateSha": candidate_sha, "runId": run_id,
                                 **_record(key), "outcome": item["outcome"]})
            _require(len(observations) <= MAX_CASES, "oversized worker observations")

    accounting = account_cases(report, observations, candidate_sha=candidate_sha, run_id=run_id)
    shard_ledger = []
    for worker_id in sorted(assigned_by_worker):
        assigned = len(assigned_by_worker[worker_id])
        if worker_id not in submitted:
            status, observed = "missing", 0
        else:
            observed = submitted[worker_id]
            status = "empty" if observed == 0 else "complete" if observed == assigned else "partial"
        shard_ledger.append({"workerId": worker_id, "status": status,
                             "assigned": assigned, "observed": observed})

    unassigned = [_record(key) for key in sorted(expected - set(owner_by_key))]
    return {"candidateSha": candidate_sha, "runId": run_id,
            "shards": shard_ledger, "unassigned": unassigned, "accounting": accounting}
