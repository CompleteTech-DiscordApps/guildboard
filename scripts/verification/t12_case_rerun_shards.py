"""Plan diagnostic T12 reruns without carrying observations across runs."""

from scripts.verification import t12_shard_assignment as assignment
from scripts.verification.t12_case_rerun_selection import select_case_reruns
from scripts.verification.t12_case_shards import merge_case_shards


def build_rerun_manifest(report, observations, workers, estimated_durations, *,
                         candidate_sha, source_run_id, rerun_id):
    """Schedule failed and missing cases on the same candidate under a fresh ID.

    Provide an estimate for every selected case. Estimates for omitted cases
    are validated but do not affect worker loads. Readiness means only that
    each requested case has a worker. Merge fresh submissions with the original
    report and the returned manifest, keeping source observations separate.
    """
    assignment._identity(candidate_sha, "invalid candidate SHA")
    assignment._identity(source_run_id, "invalid source run ID")
    assignment._identity(rerun_id, "invalid rerun ID")
    if source_run_id == rerun_id:
        raise ValueError("run IDs must be distinct")

    selection = select_case_reruns(report, observations,
                                   candidate_sha=candidate_sha, run_id=source_run_id)
    omitted = selection["sourceAccounting"]["fullyObserved"]
    plan = assignment._assign_cases(selection["failed"] + selection["missing"],
                                    candidate_sha, rerun_id, workers, estimated_durations,
                                    omitted=omitted)

    # The merger sees the entire matrix. Its unassigned keys must be exactly
    # the prior passes plus requested cases with no eligible worker.
    merged = merge_case_shards(report, plan["manifest"], [])
    if merged["unassigned"] != sorted(omitted + plan["unassignable"], key=assignment.case_key):
        raise ValueError("rerun assignments do not reconcile with the audited matrix")

    return {**plan, "selection": selection, "omitted": omitted,
            "evidenceLevel": selection["evidenceLevel"], "establishesGateCoverage": False}
