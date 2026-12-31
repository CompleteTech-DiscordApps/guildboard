"""Offline repeated-run diagnostics for GB-T12.04.02.T1, without acceptance credit."""

from collections.abc import Mapping

from scripts.verification import t12_receipt_codec as codec
from scripts.verification.t12_case_accounting import MAX_OBSERVATIONS, account_cases

MAX_RUNS = 32
RUN_FIELDS = {"candidateSha", "runId", "sequence", "observations"}
KEY_FIELDS = ("row", "environment", "gate", "case")
GROUPS = {"passed": "fullyObserved", "failed": "failed", "missing": "pending"}


def _validate_runs(runs):
    if not isinstance(runs, list) or not 2 <= len(runs) <= MAX_RUNS:
        raise ValueError("invalid run series length")
    seen = set()
    previous = -1
    for run in runs:
        if not isinstance(run, Mapping) or set(run) != RUN_FIELDS:
            raise ValueError("invalid run fields")
        codec.hex_value(run["candidateSha"], 40)
        codec.token(run["runId"])
        codec.count(run["sequence"])
        if run["candidateSha"] != runs[0]["candidateSha"]:
            raise ValueError("mixed candidate revisions")
        if run["runId"] in seen:
            raise ValueError("duplicate run ID")
        if run["sequence"] <= previous:
            raise ValueError("run sequence must be strictly increasing")
        seen.add(run["runId"])
        previous = run["sequence"]


def _pattern(observed):
    if not observed:
        return "unobserved"
    if len(observed) == 1:
        return "singleObservation"
    changes = sum(a != b for a, b in zip(observed, observed[1:]))
    if changes >= 2:
        return "intermittent"
    if not changes:
        return "alwaysFailed" if observed[0] == "failed" else "alwaysPassed"
    if observed[-1] == "passed":
        return "recovery"
    return "persistentRegression" if observed[-2] == "failed" else "regression"


def _case_summary(key, statuses, run_ids):
    indices = [i for i, status in enumerate(statuses) if status != "missing"]
    observed = [statuses[i] for i in indices]
    return {
        **dict(zip(KEY_FIELDS, key)),
        "counts": {status: statuses.count(status) for status in GROUPS},
        "statuses": statuses,
        "missingRunIds": [run for run, status in zip(run_ids, statuses) if status == "missing"],
        "transitions": [
            {"fromRunId": run_ids[i], "toRunId": run_ids[j],
             "from": statuses[i], "to": statuses[j], "missingBetween": j - i - 1}
            for i, j in zip(indices, indices[1:])
        ],
        "pattern": _pattern(observed),
        "unresolvedFailure": bool(observed) and observed[-1] == "failed",
    }


def analyze_case_instability(report, runs):
    """Compare 2–32 runs of one candidate against an audited matrix report.

    Supply a list of candidateSha, runId, sequence and observations records.
    Use T12 commit and token formats and strictly increasing integer sequences.
    Only supplied runs count. Represent a wholly missing run with an empty
    observations list. Case statuses follow the returned run order.

    Patterns describe observed results only. Two or more changes indicate
    intermittency. A single pass-to-fail change followed by another failure
    indicates a persistent regression. Gaps stay visible even after a pass.
    """
    _validate_runs(runs)
    candidate = runs[0]["candidateSha"]
    summaries = []
    histories = {}
    for run in runs:
        accounting = account_cases(report, run["observations"],
                                   candidate_sha=candidate, run_id=run["runId"])
        totals = {status: len(accounting[group]) for status, group in GROUPS.items()}
        if sum(totals.values()) > MAX_OBSERVATIONS:
            raise ValueError("oversized audited case set")
        summaries.append({"runId": run["runId"], "sequence": run["sequence"], "totals": totals})
        for status, group in GROUPS.items():
            for item in accounting[group]:
                key = tuple(item[field] for field in KEY_FIELDS)
                histories.setdefault(key, []).append(status)

    run_ids = [run["runId"] for run in runs]
    return {
        "candidateSha": candidate,
        "runs": summaries,
        "totalCases": len(histories),
        "cases": [_case_summary(key, histories[key], run_ids) for key in sorted(histories)],
    }
