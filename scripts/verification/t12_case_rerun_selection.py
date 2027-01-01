"""Build a deterministic diagnostic rerun list from one T12 case accounting."""

from scripts.verification.t12_case_accounting import account_cases

KEY_FIELDS = ("row", "environment", "gate", "case")


def select_case_reruns(report, observations, *, candidate_sha, run_id):
    """Select failed and missing cases for one exact candidate and run.

    Returned entries retain the complete audited matrix row alongside its
    row/environment/gate/case identity. Passing observations are accounted for
    but are never selected for a different run. This diagnostic has no release
    acceptance effect.
    """
    accounting = account_cases(report, observations,
                               candidate_sha=candidate_sha, run_id=run_id)
    rows = {}
    for row in report["rows"]:
        rows[(row["id"], row["environment"])] = row

    selected = {"failed": [], "missing": []}
    for status, source_field in (("failed", "failed"), ("missing", "pending")):
        for item in accounting[source_field]:
            row_key = (item["row"], item["environment"])
            selected[status].append({**item, "matrixRow": dict(rows[row_key])})

    for items in selected.values():
        items.sort(key=lambda item: tuple(item[field] for field in KEY_FIELDS))

    by_environment = {}
    for status, items in selected.items():
        for item in items:
            entry = by_environment.setdefault(item["environment"],
                                              {"environment": item["environment"],
                                               "failed": [], "missing": []})
            entry[status].append(item)

    environments = []
    for environment in sorted(by_environment):
        entry = by_environment[environment]
        failed_count = len(entry["failed"])
        missing_count = len(entry["missing"])
        environments.append({**entry,
                             "counts": {"failed": failed_count,
                                        "missing": missing_count,
                                        "selected": failed_count + missing_count}})

    selected_keys = [tuple(item[field] for field in KEY_FIELDS)
                     for status in ("failed", "missing") for item in selected[status]]
    if len(selected_keys) != len(set(selected_keys)):
        raise ValueError("selected case does not reconcile exactly once")
    if len(selected_keys) != len(accounting["failed"]) + len(accounting["pending"]):
        raise ValueError("selected case accounting mismatch")

    failed_count = len(selected["failed"])
    missing_count = len(selected["missing"])
    rerun_counts = {"failed": failed_count, "missing": missing_count,
                    "selected": failed_count + missing_count}
    source_accounting = {**accounting, "rerunSelectionCounts": rerun_counts}
    return {
        "candidateSha": candidate_sha,
        "runId": run_id,
        "evidenceLevel": "synthetic diagnostic only",
        "sourceAccounting": source_accounting,
        "failed": selected["failed"],
        "missing": selected["missing"],
        "environments": environments,
        "counts": rerun_counts,
    }
