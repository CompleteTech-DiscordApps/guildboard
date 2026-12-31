"""Compare two independently accounted executions of the audited T12 matrix."""

from scripts.verification.t12_case_accounting import account_cases

STATUSES = ("missing", "failed", "passed")


def _account_statuses(accounting):
    statuses = {}
    for status, field in (("failed", "failed"), ("passed", "fullyObserved"), ("missing", "pending")):
        for item in accounting[field]:
            key = (item["row"], item["environment"], item["gate"], item["case"])
            statuses[key] = status
    return statuses


def _key_record(key):
    return {"row": key[0], "environment": key[1], "gate": key[2], "case": key[3]}


def _ordered_keys(keys):
    return [_key_record(key) for key in sorted(keys)]


def compare_runs(report, first_observations, second_observations, *,
                 first_candidate_sha, first_run_id,
                 second_candidate_sha, second_run_id):
    """Compare two runs without combining their identities or observations.

    Each run is validated independently by ``account_cases`` against its own
    candidate SHA and run ID. Expected case keys include row and environment.
    """
    if first_run_id == second_run_id:
        raise ValueError("run IDs must be distinct")

    first = account_cases(report, first_observations,
                          candidate_sha=first_candidate_sha, run_id=first_run_id)
    second = account_cases(report, second_observations,
                           candidate_sha=second_candidate_sha, run_id=second_run_id)
    first_status = _account_statuses(first)
    second_status = _account_statuses(second)
    if first_status.keys() != second_status.keys():
        raise ValueError("matrix accounting mismatch")

    transition_keys = {(before, after): [] for before in STATUSES for after in STATUSES}
    for key in sorted(first_status):
        transition_keys[(first_status[key], second_status[key])].append(key)

    changes = {
        "lostCoverage": [key for key in sorted(first_status)
                         if first_status[key] != "missing" and second_status[key] == "missing"],
        "newFailures": [key for key in sorted(first_status)
                        if second_status[key] == "failed" and first_status[key] != "failed"],
        "newlyObserved": [key for key in sorted(first_status)
                          if first_status[key] == "missing" and second_status[key] != "missing"],
        "fixedFailures": [key for key in sorted(first_status)
                          if first_status[key] == "failed" and second_status[key] == "passed"],
    }

    def run_summary(candidate_sha, run_id, statuses):
        totals = {status: sum(value == status for value in statuses.values()) for status in STATUSES}
        return {"candidateSha": candidate_sha, "runId": run_id, "totals": totals}

    return {
        "totalCases": len(first_status),
        "runs": {
            "first": run_summary(first_candidate_sha, first_run_id, first_status),
            "second": run_summary(second_candidate_sha, second_run_id, second_status),
        },
        "transitions": [
            {"from": before, "to": after, "count": len(transition_keys[(before, after)]),
             "keys": _ordered_keys(transition_keys[(before, after)])}
            for before in STATUSES for after in STATUSES
        ],
        "changes": {name: {"count": len(keys), "keys": _ordered_keys(keys)}
                    for name, keys in changes.items()},
    }
