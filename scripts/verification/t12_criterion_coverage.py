"""Report coverage of caller-supplied accessibility criterion reviews.

This module checks supplied records only. It does not import a WCAG registry,
decide applicability, process board content, or issue a compliance verdict.
"""

from collections import Counter, defaultdict


def _nonempty_string(value, field):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field} must be a non-empty string")
    return value


def _sequence(value, field):
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field} must be a list")
    return value


def _criterion_rows(criteria):
    rows = []
    for index, criterion in enumerate(_sequence(criteria, "criteria")):
        if not isinstance(criterion, dict):
            raise ValueError(f"criteria[{index}] must be an object")
        criterion_id = _nonempty_string(criterion.get("id"), f"criteria[{index}].id")
        level = criterion.get("level")
        if not isinstance(level, str) or level not in {"A", "AA"}:
            raise ValueError(f"criteria[{index}].level must be A or AA")
        manual_required = criterion.get("manual_required")
        if type(manual_required) is not bool:
            raise ValueError(f"criteria[{index}].manual_required must be a boolean")
        rows.append((criterion_id, manual_required))
    return rows


def _evidence_rows(evidence, index):
    rows = []
    for evidence_index, item in enumerate(_sequence(evidence, f"dispositions[{index}].evidence")):
        field = f"dispositions[{index}].evidence[{evidence_index}]"
        if not isinstance(item, dict):
            raise ValueError(f"{field} must be an object")
        kind = item.get("kind")
        if not isinstance(kind, str) or kind not in {"manual", "automated"}:
            raise ValueError(f"{field}.kind must be manual or automated")
        reference = _nonempty_string(item.get("reference"), f"{field}.reference")
        rows.append((kind, reference))
    return rows


def _valid_rationale_ref(value, criterion_id):
    return (
        isinstance(value, dict)
        and value.get("criterion_id") == criterion_id
        and isinstance(value.get("reference"), str)
        and bool(value["reference"].strip())
    )


def assess_coverage(criteria, environments, dispositions):
    """Return missing, duplicate, conflicting, exclusion, and evidence records.

    Criterion records have ``id``, ``level`` (``A`` or ``AA``), and the
    caller's ``manual_required`` boolean. Environments are caller supplied
    names. Each disposition has ``criterion_id``, ``environment``, ``status``
    (``observed`` or ``excluded``), ``reviewed`` boolean, and an ``evidence``
    list of ``{kind, reference}`` records. Exclusions may carry a
    ``rationale_ref`` object with matching ``criterion_id`` and non-empty
    ``reference`` fields. Every returned list is deterministically sorted.
    """
    criterion_rows = _criterion_rows(criteria)
    environment_rows = [
        _nonempty_string(value, f"environments[{index}]")
        for index, value in enumerate(_sequence(environments, "environments"))
    ]
    if len(environment_rows) != len(set(environment_rows)):
        raise ValueError("environments must not contain duplicates")

    criterion_counts = Counter(criterion_id for criterion_id, _ in criterion_rows)
    criterion_ids = set(criterion_counts)
    manual_required = {criterion_id: required for criterion_id, required in criterion_rows}
    environment_ids = set(environment_rows)
    parsed = []
    for index, disposition in enumerate(_sequence(dispositions, "dispositions")):
        if not isinstance(disposition, dict):
            raise ValueError(f"dispositions[{index}] must be an object")
        criterion_id = _nonempty_string(disposition.get("criterion_id"), f"dispositions[{index}].criterion_id")
        environment = _nonempty_string(disposition.get("environment"), f"dispositions[{index}].environment")
        status = disposition.get("status")
        if not isinstance(status, str) or status not in {"observed", "excluded"}:
            raise ValueError(f"dispositions[{index}].status must be observed or excluded")
        reviewed = disposition.get("reviewed")
        if type(reviewed) is not bool:
            raise ValueError(f"dispositions[{index}].reviewed must be a boolean")
        evidence = _evidence_rows(disposition.get("evidence"), index)
        parsed.append({
            "criterion_id": criterion_id,
            "environment": environment,
            "status": status,
            "reviewed": reviewed,
            "evidence": evidence,
            "rationale_ref": disposition.get("rationale_ref"),
        })

    pairs = defaultdict(list)
    unknown_criteria = set()
    unknown_environments = set()
    unreviewed_exclusions = set()
    exclusions_missing_rationale = set()
    manual_evidence = set()
    automated_evidence = set()
    for item in parsed:
        criterion_id, environment = item["criterion_id"], item["environment"]
        key = (criterion_id, environment)
        pairs[key].append(item)
        if criterion_id not in criterion_ids:
            unknown_criteria.add(key)
        if environment not in environment_ids:
            unknown_environments.add(key)
        if item["status"] == "excluded":
            if not item["reviewed"]:
                unreviewed_exclusions.add(key)
            if not _valid_rationale_ref(item["rationale_ref"], criterion_id):
                exclusions_missing_rationale.add(key)
        for kind, reference in item["evidence"]:
            evidence_key = (criterion_id, environment, reference)
            if kind == "manual":
                manual_evidence.add(evidence_key)
            else:
                automated_evidence.add(evidence_key)

    expected_pairs = {
        (criterion_id, environment)
        for criterion_id in criterion_ids
        for environment in environment_ids
    }
    missing_criteria = expected_pairs - set(pairs)
    duplicate_dispositions = []
    conflicting_dispositions = []
    for (criterion_id, environment), entries in pairs.items():
        statuses = sorted({entry["status"] for entry in entries})
        key = {"criterion_id": criterion_id, "environment": environment}
        for status, count in sorted(Counter(entry["status"] for entry in entries).items()):
            if count > 1:
                duplicate_dispositions.append({**key, "status": status, "count": count})
        if len(statuses) > 1:
            conflicting_dispositions.append({**key, "statuses": statuses})

    missing_manual_evidence = set()
    for criterion_id, environment in expected_pairs:
        if not manual_required[criterion_id]:
            continue
        entries = pairs.get((criterion_id, environment), [])
        valid_exclusion = any(
            entry["status"] == "excluded"
            and entry["reviewed"]
            and _valid_rationale_ref(entry["rationale_ref"], criterion_id)
            for entry in entries
        )
        has_manual_observation = any(
            entry["status"] == "observed"
            and any(kind == "manual" for kind, _ in entry["evidence"])
            for entry in entries
        )
        if not valid_exclusion and not has_manual_observation:
            missing_manual_evidence.add((criterion_id, environment))

    def pair_rows(values):
        return [
            {"criterion_id": criterion_id, "environment": environment}
            for criterion_id, environment in sorted(values)
        ]

    return {
        "missing_criteria": pair_rows(missing_criteria),
        "duplicate_criteria": [
            {"criterion_id": criterion_id, "count": count}
            for criterion_id, count in sorted(criterion_counts.items()) if count > 1
        ],
        "unknown_criteria": pair_rows(unknown_criteria),
        "unknown_environments": pair_rows(unknown_environments),
        "duplicate_dispositions": sorted(
            duplicate_dispositions,
            key=lambda row: (row["criterion_id"], row["environment"], row["status"]),
        ),
        "conflicting_dispositions": sorted(
            conflicting_dispositions,
            key=lambda row: (row["criterion_id"], row["environment"]),
        ),
        "unreviewed_exclusions": pair_rows(unreviewed_exclusions),
        "exclusions_missing_rationale": pair_rows(exclusions_missing_rationale),
        "manual_evidence": [
            {"criterion_id": criterion_id, "environment": environment, "reference": reference}
            for criterion_id, environment, reference in sorted(manual_evidence)
        ],
        "automated_evidence": [
            {"criterion_id": criterion_id, "environment": environment, "reference": reference}
            for criterion_id, environment, reference in sorted(automated_evidence)
        ],
        "missing_manual_evidence": pair_rows(missing_manual_evidence),
    }
