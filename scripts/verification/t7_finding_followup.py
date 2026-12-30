"""Summarize synthetic accessibility finding follow-up evidence.

This local report preserves observations by task, environment, input method,
and revision. It does not decide product support, WCAG conformance, or release
readiness. Input references are opaque fixture identifiers, never paths.
"""

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

VERSION = 1
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
FIXTURE_RE = re.compile(r"^fx[-_][A-Za-z0-9_-]{6,64}$")
SEVERITIES = {"critical", "serious", "moderate", "minor"}
SOURCES = {"manual", "automated"}
RESULTS = {"pass", "fail", "blocked"}
DISPOSITIONS = {"open", "fixed", "accepted", "not_applicable"}


def _opaque(value):
    return isinstance(value, str) and ID_RE.fullmatch(value) is not None


def _fixture(value):
    return isinstance(value, str) and FIXTURE_RE.fullmatch(value) is not None


def _key(item, fields):
    return tuple(item.get(field) for field in fields)


def validate(evidence):
    """Return schema and reference errors without mutating supplied evidence."""
    errors = []
    if not isinstance(evidence, dict):
        return ["expected an evidence object"]
    allowed_top = {"version", "supported_critical_tasks", "observations", "dispositions", "retests"}
    for field in sorted(set(evidence) - allowed_top):
        errors.append(f"evidence.{field}: unknown field")
    if type(evidence.get("version")) is not int or evidence["version"] != VERSION:
        errors.append("version: expected integer 1")
    supported = evidence.get("supported_critical_tasks")
    if not isinstance(supported, list):
        errors.append("supported_critical_tasks: expected a list")
        supported = []
    for index, task in enumerate(supported):
        if not _opaque(task):
            errors.append(f"supported_critical_tasks[{index}]: expected opaque task ID")
    if len(supported) != len(set(x for x in supported if isinstance(x, str))):
        errors.append("supported_critical_tasks: duplicate task ID")

    tables = (
        ("observations", evidence.get("observations"),
         ("finding", "task", "environment", "input_method", "revision", "severity", "source", "result", "fixture_ref")),
        ("dispositions", evidence.get("dispositions"),
         ("finding", "task", "environment", "input_method", "status", "revision", "fixture_ref")),
        ("retests", evidence.get("retests"),
         ("finding", "task", "environment", "input_method", "revision", "result", "fixture_ref")),
    )
    seen = {name: set() for name, _, _ in tables}
    for name, items, fields in tables:
        if not isinstance(items, list):
            errors.append(f"{name}: expected a list")
            continue
        for index, item in enumerate(items):
            prefix = f"{name}[{index}]"
            if not isinstance(item, dict):
                errors.append(f"{prefix}: expected an object")
                continue
            for field in sorted(set(item) - set(fields)):
                errors.append(f"{prefix}.{field}: unknown field")
            for field in fields:
                if field not in item:
                    errors.append(f"{prefix}.{field}: missing")
            for field in ("finding", "task", "environment", "input_method"):
                if field in item and not _opaque(item[field]):
                    errors.append(f"{prefix}.{field}: expected opaque ID")
            if "revision" in item and not _opaque(item["revision"]):
                errors.append(f"{prefix}.revision: expected opaque revision ID")
            if "fixture_ref" in item and not _fixture(item["fixture_ref"]):
                errors.append(f"{prefix}.fixture_ref: expected opaque fixture reference")
            if name == "observations":
                if item.get("severity") not in SEVERITIES:
                    errors.append(f"{prefix}.severity: invalid severity")
                if item.get("source") not in SOURCES:
                    errors.append(f"{prefix}.source: invalid source")
                if item.get("result") not in RESULTS:
                    errors.append(f"{prefix}.result: invalid result")
                key_fields = ("finding", "task", "environment", "input_method", "revision")
            elif name == "dispositions":
                if item.get("status") not in DISPOSITIONS:
                    errors.append(f"{prefix}.status: invalid disposition")
                key_fields = ("finding", "task", "environment", "input_method", "revision")
            else:
                if item.get("result") not in RESULTS:
                    errors.append(f"{prefix}.result: invalid result")
                key_fields = ("finding", "task", "environment", "input_method", "revision")
            if all(field in item for field in key_fields):
                key = _key(item, key_fields)
                if key in seen[name]:
                    errors.append(f"{prefix}: duplicate evidence key")
                seen[name].add(key)
    return errors


def report(evidence):
    """Return findings and unresolved signals; malformed evidence fails closed."""
    errors = validate(evidence)
    if errors:
        return {
            "critical_task_blockers": [],
            "automated_findings_without_disposition": [],
            "fixes_without_matching_retest": [],
            "finding_statuses": {},
            "errors": errors,
            "highlights": ["Evidence is malformed; no finding is treated as resolved."],
        }

    supported = set(evidence["supported_critical_tasks"])
    observations = evidence["observations"]
    dispositions = evidence["dispositions"]
    retests = evidence["retests"]
    retest_keys = {(r["finding"], r["task"], r["environment"], r["input_method"], r["revision"]): r
                   for r in retests}

    blockers = []
    automated = []
    statuses = defaultdict(lambda: {"failed_observations": [], "passing_observations": [],
                                    "blocked_observations": [], "dispositions": [], "retests": [],
                                    "resolved": False, "resolved_contexts": []})
    for observation in observations:
        finding = observation["finding"]
        row = statuses[finding]
        snapshot = {field: observation[field] for field in
                    ("task", "environment", "input_method", "revision", "result", "fixture_ref")}
        if observation["result"] == "fail":
            row["failed_observations"].append(snapshot)
        elif observation["result"] == "pass":
            row["passing_observations"].append(snapshot)
        else:
            row["blocked_observations"].append(snapshot)
        if observation["task"] in supported and observation["result"] in {"fail", "blocked"}:
            blockers.append({"finding": finding, **snapshot})
        if observation["source"] == "automated" and observation["severity"] in {"critical", "serious"}:
            if not any(d["finding"] == finding and d["task"] == observation["task"]
                       and d["environment"] == observation["environment"]
                       and d["input_method"] == observation["input_method"] for d in dispositions):
                automated.append({"finding": finding, **snapshot, "severity": observation["severity"]})

    for retest in retests:
        statuses[retest["finding"]]["retests"].append({
            "task": retest["task"], "environment": retest["environment"],
            "input_method": retest["input_method"], "revision": retest["revision"],
            "result": retest["result"], "fixture_ref": retest["fixture_ref"]})

    missing_retests = []
    for disposition in dispositions:
        key = _key(disposition, ("finding", "task", "environment", "input_method", "revision"))
        statuses[disposition["finding"]]["dispositions"].append({
            "task": disposition["task"], "environment": disposition["environment"],
            "input_method": disposition["input_method"], "status": disposition["status"],
            "revision": disposition["revision"], "fixture_ref": disposition["fixture_ref"]})
        if disposition["status"] == "fixed":
            retest = retest_keys.get(key)
            if retest is None or retest["result"] != "pass":
                missing_retests.append({"finding": disposition["finding"], "task": disposition["task"],
                                        "environment": disposition["environment"],
                                        "input_method": disposition["input_method"],
                                        "revision": disposition["revision"]})
            else:
                context = {"task": disposition["task"], "environment": disposition["environment"],
                           "input_method": disposition["input_method"], "revision": disposition["revision"]}
                row = statuses[disposition["finding"]]
                row["resolved_contexts"].append(context)
                row["resolved"] = True

    # History stays visible. Resolution applies to exact task/environment/input
    # contexts; a fixed repeat in one context cannot clear another context's failure.
    resolved_contexts_by_finding = {}
    for finding, row in statuses.items():
        failed_contexts = {(item["task"], item["environment"], item["input_method"])
                           for item in row["failed_observations"] + row["blocked_observations"]}
        resolved_contexts = {(item["task"], item["environment"], item["input_method"])
                             for item in row["resolved_contexts"]}
        resolved_contexts_by_finding[finding] = resolved_contexts
        row["resolved"] = bool(failed_contexts) and failed_contexts <= resolved_contexts
    blockers = [item for item in blockers
                if (item["task"], item["environment"], item["input_method"])
                not in resolved_contexts_by_finding.get(item["finding"], set())]
    result_statuses = dict(statuses)
    highlights = []
    if blockers:
        blocker_ids = ", ".join(sorted({item["finding"] for item in blockers}))
        highlights.append(
            f"{len(blockers)} supported critical-task observation(s) failed or were blocked "
            f"for finding(s): {blocker_ids}.")
    if automated:
        highlights.append(f"{len(automated)} serious or critical automated finding(s) lack a disposition.")
    if missing_retests:
        highlights.append(f"{len(missing_retests)} fixed finding(s) lack a passing matching repeat observation.")
    if not highlights:
        highlights.append("No configured follow-up signals remain; reviewer decisions and acceptance are still pending.")
    return {
        "critical_task_blockers": blockers,
        "automated_findings_without_disposition": automated,
        "fixes_without_matching_retest": missing_retests,
        "finding_statuses": result_statuses,
        "errors": [],
        "highlights": highlights,
    }


def reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate object key: {key}")
        result[key] = value
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path, help="synthetic evidence JSON file")
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding="utf-8") as source:
            evidence = json.load(source, object_pairs_hook=reject_duplicate_keys)
    except (OSError, ValueError) as exc:
        print(f"Cannot read evidence: {exc}", file=sys.stderr)
        return 2
    result = report(evidence)
    print(json.dumps(result, indent=2, sort_keys=True))
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    sys.exit(main())
