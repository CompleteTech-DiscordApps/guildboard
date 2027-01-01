#!/usr/bin/env python3
"""Look up audited T12 observations by native verification issue number."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification import t12_regression_matrix as regression


def lookup(report, issue_number):
    """Return direct row ownership and requirement-level references separately."""
    if type(issue_number) is not int or issue_number <= 0:
        raise ValueError("issue number must be a positive integer")

    issues_by_id = {
        issue_id: issue["url"].rsplit("/", 1)[-1]
        for issue_id, issue in report["verificationIssues"].items()
    }
    direct = []
    for row in report["rows"]:
        if row["issue"] != issue_number:
            continue
        direct.append({
            "row": [row["id"], row["environment"]],
            "owner": row["owner"],
            "method": row["method"],
            "status": row["status"],
            "limitation": row["limitation"],
            "gates": [
                {"gate": gate, "cases": row["casesByGate"][gate]}
                for gate in row["gates"]
            ],
        })

    rows_by_key = {(row["id"], row["environment"]): row for row in report["rows"]}

    def observation_view(link, gate, *, scoped=False):
        row = rows_by_key[tuple(link["row"])]
        view = {
            "row": link["row"],
            "gate": gate,
            "environment": row["environment"],
            "owner": row["owner"],
            "method": row["method"],
            "cases": link["cases"],
            "status": link["status"],
            "limitation": row["limitation"],
            "relationship": ("direct_row_owner" if row["issue"] == issue_number
                             else "requirement_reference"),
        }
        if scoped:
            view["requirementSource"] = link["requirementSource"]
        return view

    references = []
    for requirement in report["requirements"]:
        if not any(issues_by_id.get(issue_id) == str(issue_number)
                   for issue_id in requirement["verification"]):
            continue
        references.append({
            "requirement": requirement["text"],
            "source": requirement["source"],
            "gate": requirement["gate"],
            "verificationIssues": requirement["verification"],
            "observations": [observation_view(link, requirement["gate"])
                             for link in requirement["issueLevelObservationLinks"]],
            "scopedObservations": [observation_view(link, requirement["gate"], scoped=True)
                                   for link in requirement["scopeObservationLinks"]],
        })

    return {
        "issue": issue_number,
        "directRowOwnership": direct,
        "requirementReferences": references,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("issue_number", help="positive native verification issue number")
    options = parser.parse_args(argv)
    if not re.fullmatch(r"[1-9][0-9]*", options.issue_number):
        print("Invalid issue number: expected a positive decimal integer", file=sys.stderr)
        return 2
    issue_number = int(options.issue_number)

    try:
        report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        result = lookup(report, issue_number)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, StopIteration) as error:
        print(f"Invalid regression matrix: {error}", file=sys.stderr)
        return 1

    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
