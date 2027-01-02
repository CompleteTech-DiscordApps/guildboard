#!/usr/bin/env python3
"""List GB-T13.S1 follow-up for a private candidate using a synthetic JSON inventory.

Supply the complete staged identity once for the entire inventory. For example,
with the identity object abbreviated here, a review with one of two checks is

  {"identity": {...},
   "reviews": [{"evidenceId": "prior", "issue": "GB-T12.MVP1",
                "assessmentRef": "reports/assessment.md",
                "affectedScopes": ["save", "reload"]}],
   "checks": [{"forEvidenceId": "prior", "evidenceId": "rerun",
               "issue": "GB-T12.MVP1", "scope": "save"}]}

Use null for a missing assessmentRef. The inventory is limited to 512 KiB,
128 reviews, 128 affected scopes per review and 128 checks. An evidence ID
can name only one review or check. Results, levels and environments come
from the verified manifest. Scope declarations and document references
are supplied by the reviewer and their contents are not verified here.

A different revision is historical for this report. Ancestry is unknown.
Each historical row links to its review and current checks. Indices start at
zero in manifest evidence, inventory reviews and checks, and the review's
affectedScopes. An empty scope list leaves verification missing. A rerun
must match the original environment and evidence level.

Exit 0 means a report was produced. An empty followUp list grants no
acceptance or release authority.
"""

import argparse
from pathlib import Path
import sys

if __package__:
    from . import stage_candidate as stage
else:
    # Isolated Python omits the script directory from its import path.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import stage_candidate as stage


BASE_REPORT = {"schemaVersion": stage.SCHEMA, "operation": "evidence-revisions"}
MAX_ROWS = 128
REVIEW_FIELDS = {"evidenceId", "issue", "assessmentRef", "affectedScopes"}
CHECK_FIELDS = {"evidenceId", "issue", "forEvidenceId", "scope"}


def _valid_scope(value):
    return (type(value) is str and 0 < len(value) <= 256
            and value.isprintable() and bool(value.strip()))


def _index_inventory(inventory, identity, evidence):
    """Validate all links before returning any results, including partial coverage."""
    stage.require(stage.record(inventory, {"identity", "reviews", "checks"}), "inventory")
    stage.require(inventory["identity"] == identity, "identity")
    for key in ("reviews", "checks"):
        stage.require(type(inventory[key]) is list and len(inventory[key]) <= MAX_ROWS, key)

    # IDs are unique within this verified manifest, never across candidates.
    positions = {row["id"]: i for i, row in enumerate(evidence)}
    reviews = {}
    checks = {}
    for i, review in enumerate(inventory["reviews"]):
        stage.require(stage.record(review, REVIEW_FIELDS), "review")
        key = review["evidenceId"]
        stage.require(type(key) is str and key in positions, "review-target")
        original = evidence[positions[key]]
        stage.require(original["revision"] != identity["revision"]
                      and original["issue"] == review["issue"], "review-target")
        stage.require(key not in reviews, "duplicate-review")
        ref = review["assessmentRef"]
        stage.require(ref is None or stage.ref_ok(ref), "assessment-ref")
        scopes = review["affectedScopes"]
        stage.require(type(scopes) is list and len(scopes) <= MAX_ROWS
                      and all(_valid_scope(s) for s in scopes)
                      and len(set(scopes)) == len(scopes), "affected-scopes")
        reviews[key] = (i, review)
        checks[key] = []

    used = set()
    for i, check in enumerate(inventory["checks"]):
        stage.require(stage.record(check, CHECK_FIELDS), "check")
        target = check["forEvidenceId"]
        key = check["evidenceId"]
        stage.require(type(target) is str and target in reviews
                      and type(key) is str and key in positions, "check-target")
        stage.require(key not in used, "duplicate-check")
        used.add(key)
        _, review = reviews[target]
        rerun = evidence[positions[key]]
        stage.require(rerun["revision"] == identity["revision"]
                      and rerun["issue"] == check["issue"] == review["issue"], "check-target")
        scopes = review["affectedScopes"]
        stage.require(check["scope"] in scopes, "check-scope")
        checks[target].append({"scopeIndex": scopes.index(check["scope"]),
                               "checkIndex": i, "evidenceIndex": positions[key]})
    return reviews, checks


def _follow_up(original, review, links, evidence):
    findings = []
    if original["result"] != "pass":
        category = "original-blocked" if original["result"] == "blocked" else "original-failed"
        findings.append({"category": category})
    if review is None or review["assessmentRef"] is None:
        findings.append({"category": "missing-assessment"})
    if review is None or not review["affectedScopes"]:
        findings.append({"category": "missing-verification"})
        return findings

    linked = {link["scopeIndex"] for link in links}
    for i in range(len(review["affectedScopes"])):
        if i not in linked:
            findings.append({"category": "missing-verification", "scopeIndex": i})

    # Keep every attempt visible even when another attempt for the same scope passed.
    for link in links:
        row = evidence[link["evidenceIndex"]]
        index = link["checkIndex"]
        for field in ("environment", "level"):
            if row[field] != original[field]:
                findings.append({"category": f"{field}-mismatch", "checkIndex": index})
        if row["result"] != "pass":
            category = "rerun-blocked" if row["result"] == "blocked" else "rerun-failed"
            findings.append({"category": category, "checkIndex": index})
    return findings


def report(output, version, inventory):
    """Read one private staged version and its separate synthetic review file."""
    stage.require(stage.version_ok(version), "version")
    with stage.directory(Path(output)) as root:
        stage.require_private(root)
        manifest, identity = stage.verify_bundle(stage.read_bundle(root, version))
    stage.require(identity["version"] == version, "version")

    raw = stage.external_file(Path(inventory), stage.LIMIT, "inventory")
    data = stage.decode(raw, stage.LIMIT, "inventory")
    evidence = manifest["evidence"]
    reviews, checks = _index_inventory(data, identity, evidence)
    rows = []
    for i, row in enumerate(evidence):
        current = row["revision"] == identity["revision"]
        entry = {"evidenceIndex": i, "revision": "current" if current else "historical",
                 "result": row["result"]}
        if not current:
            index, review = reviews.get(row["id"], (None, None))
            links = checks.get(row["id"], [])
            entry.update(reviewIndex=index, checks=links,
                         followUp=_follow_up(row, review, links, evidence))
        rows.append(entry)
    return {**BASE_REPORT, "outcome": "REPORTED", "evidence": rows}


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise stage.Invalid("arguments")


def main(argv=None):
    parser = _Parser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
                     allow_abbrev=False)
    parser.add_argument("--output", required=True, type=Path, help="private staging root")
    parser.add_argument("--version", required=True, help="exact staged version")
    parser.add_argument("--inventory", required=True, type=Path, help="local review JSON file")
    try:
        args = parser.parse_args(argv)
        result = report(args.output, args.version, args.inventory)
    except stage.Invalid as error:
        result = {**BASE_REPORT, "outcome": "INVALID_INPUT", "category": str(error)}
    except (OSError, UnicodeError):
        result = {**BASE_REPORT, "outcome": "INPUT_UNAVAILABLE"}
    sys.stdout.buffer.write(stage.canonical(result))
    return 0 if result["outcome"] == "REPORTED" else 2


if __name__ == "__main__":
    sys.exit(main())
