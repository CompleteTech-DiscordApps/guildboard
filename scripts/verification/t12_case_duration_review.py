"""Review supplied T12 shard timings without changing assignments or case outcomes."""

import math
from collections import Counter
from collections.abc import Mapping
from sys import float_info

from scripts.verification import t12_case_shards as shards
from scripts.verification.t12_shard_assignment import DURATION_FIELDS, KEY_FIELDS


MAX_MS = 2**63 - 1
RETURN_FIELDS = shards.WORKER_FIELDS | {"windowStartMs", "windowEndMs"}
TIMING_FIELDS = shards.KEY_FIELDS | {"startMs", "endMs"}


def _fields(record, expected):
    if not isinstance(record, Mapping) or set(record) != expected:
        raise ValueError("invalid duration review fields")


def _key(record):
    key = tuple(record[field] for field in KEY_FIELDS)
    if not all(isinstance(part, str) and part for part in key):
        raise ValueError("invalid case key")
    return key


def _estimates(records, expected):
    if not isinstance(records, list) or len(records) != len(expected):
        raise ValueError("estimates must cover every audited case")
    durations = {}
    for record in records:
        _fields(record, DURATION_FIELDS)
        key = _key(record)
        if key not in expected or key in durations:
            raise ValueError("unknown or duplicate estimate")
        seconds = record["estimatedSeconds"]
        if type(seconds) not in (float, int) or not 0 <= seconds <= float_info.max:
            raise ValueError("invalid estimated seconds")
        durations[key] = seconds
    return durations


def _total(seconds):
    try:
        return math.fsum(seconds)
    except OverflowError as error:
        raise ValueError("estimated seconds exceed numeric range") from error


def _clock(value):
    if type(value) is not int or not 0 <= value <= MAX_MS:
        raise ValueError("invalid millisecond clock")
    return value


def _timings(worker, assigned, start, end):
    observations = worker["observations"]
    if not isinstance(observations, list) or len(observations) > len(assigned):
        raise ValueError("invalid observation list for assignment")
    timings = {}
    for observation in observations:
        _fields(observation, TIMING_FIELDS)
        key = _key(observation)
        if key not in assigned or key in timings:
            raise ValueError("duplicate timing or wrong worker assignment")
        left = _clock(observation["startMs"])
        right = observation["endMs"]
        if not start <= left <= end or (right is not None and not left <= _clock(right) <= end):
            raise ValueError("reversed timing or outside worker window")
        timings[key] = (left, right)
    return timings


def _append_span(spans, start, end):
    if spans and spans[-1]["endMs"] == start:
        spans[-1]["endMs"] = end
    else:
        spans.append({"startMs": start, "endMs": end})


def _timeline(start, end, comparable):
    if start is None:
        return {"busyMs": None, "idleMs": None, "idleGaps": None,
                "overlapMs": None, "overlaps": None}

    # Combine simultaneous starts and ends before changing the active count.
    # Each span contributes elapsed time once, even with three or more cases.
    changes = Counter({end: 0})
    for case in comparable:
        changes[case["startMs"]] += 1
        changes[case["endMs"]] -= 1

    idle, overlaps = [], []
    busy_ms = overlap_ms = active = 0
    previous = start
    for point in sorted(changes):
        if point > previous:
            if active:
                busy_ms += point - previous
            else:
                _append_span(idle, previous, point)
            if active >= 2:
                overlap_ms += point - previous
                _append_span(overlaps, previous, point)
        active += changes[point]
        previous = point
    return {"busyMs": busy_ms, "idleMs": end - start - busy_ms, "idleGaps": idle,
            "overlapMs": overlap_ms, "overlaps": overlaps}


def _review_worker(worker_id, assigned, estimates, worker):
    start = end = None
    timings = {}
    if worker is not None:
        start, end = _clock(worker["windowStartMs"]), _clock(worker["windowEndMs"])
        if start > end:
            raise ValueError("reversed worker window")
        timings = _timings(worker, assigned, start, end)

    keys = sorted(assigned)
    comparable, unfinished, missing = [], [], []
    observed_ms = 0
    for key in keys:
        case = dict(zip(KEY_FIELDS, key))
        if key not in timings:
            missing.append(case)
            continue
        left, right = timings[key]
        case.update(startMs=left, endMs=right)
        if right is None:
            unfinished.append(case)
            continue
        observed_ms += right - left
        seconds = (right - left) / 1000
        comparable.append({**case, "estimatedSeconds": estimates[key],
                           "observedSeconds": seconds, "deltaSeconds": seconds - estimates[key]})

    status = "missing" if worker is None else "empty"
    if timings:
        status = "partial" if unfinished or missing else "complete"
    estimated = observed = delta = None
    if comparable:
        estimated = _total(case["estimatedSeconds"] for case in comparable)
        observed = observed_ms / 1000
        delta = observed - estimated
    return {
        "workerId": worker_id, "status": status, "assigned": len(assigned),
        "plannedSeconds": _total(estimates[key] for key in keys),
        "comparableEstimatedSeconds": estimated, "observedSeconds": observed,
        "deltaSeconds": delta, "comparable": comparable,
        "unfinished": unfinished, "missingTiming": missing,
        "windowStartMs": start, "windowEndMs": end, **_timeline(start, end, comparable),
    }


def review_case_durations(report, manifest, estimated_durations, worker_returns):
    """Compare one manifest with its original estimates and timing-only returns.

    Supply the audited matrix report and the same full-key estimatedSeconds list
    used by build_manifest. Each return has candidateSha, runId, workerId,
    windowStartMs, windowEndMs and observations. Each observation has the four
    case fields (row, environment, gate, case) plus startMs and endMs. A null
    endMs means unfinished. Clocks are per-worker nonnegative integer milliseconds
    through 2**63 - 1. Intervals are half-open and may have zero length.

    plannedSeconds covers all assigned cases. The comparison sums case durations
    with both endpoints, including concurrent work. Deltas are observed minus
    estimated. Busy time is their union, overlaps cover at least two cases and
    idle gaps are the complement of measured work inside the declared window.
    With incomplete timing, gaps do not prove inactivity. A missing return has
    no known window. This diagnostic supplies no pass results or release credit.
    """
    # Use the shard validator with no outcomes to get the audited case set and
    # unassigned keys. Timing records never enter the pass/fail accounting path.
    plan = shards.merge_case_shards(report, manifest, [])
    expected = {_key(case) for case in plan["accounting"]["pending"]}
    estimates = _estimates(estimated_durations, expected)
    assignments = {shard["workerId"]: {_key(case) for case in shard["cases"]}
                   for shard in manifest["assignments"]}

    if not isinstance(worker_returns, list) or len(worker_returns) > shards.MAX_WORKERS:
        raise ValueError("invalid or oversized worker returns")
    returns = {}
    for worker in worker_returns:
        _fields(worker, RETURN_FIELDS)
        worker_id = worker["workerId"]
        if not isinstance(worker_id, str) or worker_id not in assignments or worker_id in returns:
            raise ValueError("unknown or duplicate worker return")
        if worker["candidateSha"] != plan["candidateSha"] or worker["runId"] != plan["runId"]:
            raise ValueError("worker candidate or run mismatch")
        returns[worker_id] = worker

    workers = [_review_worker(name, assignments[name], estimates, returns.get(name))
               for name in sorted(assignments)]
    return {"candidateSha": plan["candidateSha"], "runId": plan["runId"],
            "evidenceLevel": "synthetic diagnostic only", "workers": workers,
            "unassigned": plan["unassigned"]}
