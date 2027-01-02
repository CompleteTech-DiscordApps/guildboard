#!/usr/bin/env python3
"""Compare two synthetic known-issue lists supplied as one JSON object on stdin."""

import json
import re
import sys


MAX_BYTES = 256 * 1024
MAX_ROWS = 128
SURFACES = {"http-api", "websocket", "data-export", "configuration", "operator"}
DETAILS = ("impact", "workaround")
REVISION = re.compile(r"[0-9a-f]{40}")
ISSUE = re.compile(r"GB-T[0-9]+(?:\.[A-Z0-9]+)*")
REF_PART = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*")


def _unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate member")
    return result


def _record(value, fields):
    if type(value) is not dict or value.keys() != fields:
        raise ValueError("invalid fields")


def _index(rows, fields):
    if type(rows) is not list or len(rows) > MAX_ROWS:
        raise ValueError("invalid list")
    indexed = {}
    for row in rows:
        _record(row, {"issue", "surface", *fields})
        if any(type(v) is not str or not 1 <= len(v) <= 256
               or not v.isprintable() or v != v.strip() for v in row.values()):
            raise ValueError("invalid text")
        key = row["issue"], row["surface"]
        if not ISSUE.fullmatch(row["issue"]) or row["surface"] not in SURFACES:
            raise ValueError("invalid scope")
        if key in indexed:
            raise ValueError("duplicate scope")
        indexed[key] = row
    return indexed


def _snapshot(snapshot, source, previous_issues=None):
    _record(snapshot, {"revision", "issues", "resolutions"})
    revision = snapshot["revision"]
    if type(revision) is not str or not REVISION.fullmatch(revision):
        raise ValueError("invalid revision")
    issues = _index(snapshot["issues"], DETAILS)
    evidence = _index(snapshot["resolutions"], ("revision", "ref"))
    resolutions = {}
    unused = []
    for key, row in sorted(evidence.items()):
        if (not REVISION.fullmatch(row["revision"])
                or not all(REF_PART.fullmatch(part) for part in row["ref"].split("/"))):
            raise ValueError("invalid resolution")
        if row["revision"] != revision:
            reason = "revision_mismatch"
        elif key in issues:
            reason = "still_disclosed"
        elif previous_issues is not None and key not in previous_issues:
            reason = "no_previous_issue"
        else:
            resolutions[key] = row
            continue
        unused.append({"source": source, "reason": reason, **row})
    return issues, resolutions, unused


def compare(review):
    """Classify each active issue/surface pair once, without following evidence refs."""
    _record(review, {"previous", "candidate"})
    before, previously_resolved, old_unused = _snapshot(review["previous"], "previous")
    after, resolutions, unused = _snapshot(review["candidate"], "candidate", before)
    report = {
        "previous_revision": review["previous"]["revision"],
        "candidate_revision": review["candidate"]["revision"],
        "newly_disclosed": [], "reopened": [], "continuing": [], "changed": [],
        "resolved": [], "omitted": [], "unused_resolutions": old_unused + unused,
    }
    for key in sorted(before.keys() | after.keys()):
        if key not in before:
            group = "reopened" if key in previously_resolved else "newly_disclosed"
            report[group].append(after[key])
        elif key not in after:
            if key in resolutions:
                report["resolved"].append(resolutions[key])
            else:
                report["omitted"].append(before[key])
        elif before[key] == after[key]:
            report["continuing"].append(after[key])
        else:
            changes = {
                field: {"before": before[key][field], "after": after[key][field]}
                for field in DETAILS if before[key][field] != after[key][field]
            }
            report["changed"].append({"issue": key[0], "surface": key[1], "changes": changes})

    return report


def main():
    try:
        if len(sys.argv) != 1:
            raise ValueError("expected stdin only")
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("review too large")
        review = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)
        report = compare(review)
    except (OSError, ValueError, RecursionError):
        print("invalid review input", file=sys.stderr)
        return 2
    print(json.dumps(report, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
