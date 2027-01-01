"""Synthetic predecessor/outcome counts for repeated T12 case schedules.

This is a descriptive diagnostic only. It does not establish causation or
change a case or release-gate verdict.
"""

from collections import defaultdict
from collections.abc import Mapping

from scripts.verification import t12_receipt_codec as codec
from scripts.verification.t12_case_accounting import account_cases

MAX_SCHEDULES = 256
ORDER_FIELDS = {"row", "environment", "gate", "case"}
SCHEDULE_FIELDS = {"candidateSha", "runId", "workerId", "environment", "order", "observations"}
KEY_FIELDS = ("row", "environment", "gate", "case")


def _key(item):
    if not isinstance(item, Mapping) or set(item) != ORDER_FIELDS:
        raise ValueError("invalid execution order entry")
    values = tuple(item[field] for field in KEY_FIELDS)
    if any(not isinstance(value, str) or not value for value in values):
        raise ValueError("invalid execution order identity")
    return values


def _environment_report(report, environment):
    rows = []
    for row in report["rows"]:
        if row.get("environment") != environment:
            continue
        gates = row.get("gates", [])
        by_gate = row.get("casesByGate", {})
        rows.append({"id": row["id"], "environment": environment,
                     "gates": gates, "casesByGate": by_gate})
    if not rows:
        raise ValueError("unknown schedule environment")
    return {"rows": rows}


def _validate_schedules(report, schedules):
    if not isinstance(schedules, list) or not 2 <= len(schedules) <= MAX_SCHEDULES:
        raise ValueError("invalid schedule series length")
    candidate = schedules[0].get("candidateSha") if isinstance(schedules[0], Mapping) else None
    codec.hex_value(candidate, 40)
    seen_runs = set()
    previous_by_worker = {}
    for schedule in schedules:
        if not isinstance(schedule, Mapping) or set(schedule) != SCHEDULE_FIELDS:
            raise ValueError("invalid schedule fields")
        if schedule["candidateSha"] != candidate:
            raise ValueError("mixed candidate revisions")
        run_id, worker_id, environment = (schedule[name] for name in ("runId", "workerId", "environment"))
        if not isinstance(environment, str) or not environment:
            raise ValueError("invalid schedule identity")
        codec.token(run_id)
        codec.token(worker_id)
        run_key = (run_id, worker_id)
        if run_key in seen_runs:
            raise ValueError("duplicate worker schedule")
        seen_runs.add(run_key)

        order = schedule["order"]
        scoped_report = _environment_report(report, environment)
        observations = schedule["observations"]
        if not isinstance(observations, list):
            raise ValueError("invalid observations")
        accounted = account_cases(scoped_report, observations, candidate_sha=candidate, run_id=run_id)
        observed = {tuple(item[field] for field in KEY_FIELDS)
                    for group in ("failed", "fullyObserved") for item in accounted[group]}
        pending = {tuple(item[field] for field in KEY_FIELDS) for item in accounted["pending"]}
        if order is None:
            continue
        if not isinstance(order, list) or not order:
            raise ValueError("invalid execution order")
        keys = [_key(item) for item in order]
        if len(keys) != len(set(keys)):
            raise ValueError("duplicate execution order position")
        if any(key[1] != environment for key in keys):
            raise ValueError("execution order crosses environments")

        if set(keys) != observed | pending or any(key[1] != environment for key in observed | pending):
            raise ValueError("schedule must cover one complete environment case set")
        prior = previous_by_worker.get(worker_id)
        if prior is not None and prior != environment:
            raise ValueError("worker cannot cross environments")
        previous_by_worker[worker_id] = environment
    return candidate


def analyze_case_order_sensitivity(report, schedules):
    """Count case outcomes by immediate predecessor within each worker.

    Each schedule is one worker's complete execution order for one run. Order
    entries are full ``row/environment/gate/case`` identities, so same-named
    cases in different gates remain distinct. A worker start is represented by
    ``"workerStart"``. Schedules without order evidence are listed separately.
    Outcome counts include pass, fail, and missing observations, with sample
    counts shown explicitly. Results are synthetic associations, not causation.
    """
    candidate = _validate_schedules(report, schedules)
    groups = defaultdict(lambda: {"pass": 0, "fail": 0, "missing": 0, "samples": 0})
    missing_order = []
    schedule_summaries = []
    for schedule in schedules:
        scoped_report = _environment_report(report, schedule["environment"])
        accounting = account_cases(scoped_report, schedule["observations"], candidate_sha=candidate,
                                   run_id=schedule["runId"])
        outcomes = {}
        for outcome, group in (("pass", "fullyObserved"), ("fail", "failed"), ("missing", "pending")):
            for item in accounting[group]:
                outcomes[tuple(item[field] for field in KEY_FIELDS)] = outcome
        if schedule["order"] is None:
            for key in sorted(outcomes):
                missing_order.append({"runId": schedule["runId"], "workerId": schedule["workerId"],
                                      "row": key[0], "environment": key[1], "gate": key[2],
                                      "case": key[3], "outcome": outcomes[key]})
            schedule_summaries.append({"runId": schedule["runId"], "workerId": schedule["workerId"],
                                       "environment": schedule["environment"], "orderedCases": 0})
            continue
        previous = ("0", "", "", "", "")
        for item in schedule["order"]:
            key = _key(item)
            group_key = (*key, schedule["workerId"], previous)
            counts = groups[group_key]
            outcome = outcomes[key]
            counts[outcome] += 1
            counts["samples"] += 1
            previous = ("1", *key)
        schedule_summaries.append({"runId": schedule["runId"], "workerId": schedule["workerId"],
                                   "environment": schedule["environment"],
                                   "orderedCases": len(schedule["order"])})

    results = []
    for key in sorted(groups):
        row, environment, gate, case, worker_id, predecessor_key = key
        predecessor = ({"kind": "workerStart"} if predecessor_key[0] == "0" else
                       {"kind": "case", "row": predecessor_key[1],
                        "environment": predecessor_key[2], "gate": predecessor_key[3],
                        "case": predecessor_key[4]})
        results.append({"row": row, "environment": environment, "gate": gate, "case": case,
                        "workerId": worker_id, "predecessor": predecessor, **groups[key]})
    return {"candidateSha": candidate, "schedules": schedule_summaries,
            "missingOrderEvidence": missing_order, "cases": results}


__all__ = ["MAX_SCHEDULES", "analyze_case_order_sensitivity"]
