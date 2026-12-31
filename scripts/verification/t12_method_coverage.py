#!/usr/bin/env python3
"""Report planned method coverage from the audited T12 regression matrix."""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def build_coverage(rows, unavailable_environments=()):
    """Group gate cases by their original evidence row metadata.

    Coverage is a plan derived only from rows present in the audited matrix.
    Removing an environment removes its rows; it never substitutes another
    evidence class or method for a missing row.
    """
    unavailable = set(unavailable_environments)
    all_environments = sorted({row["environment"] for row in rows})
    unknown = unavailable - set(all_environments)
    if unknown:
        raise ValueError(f"unknown unavailable environments: {sorted(unknown)}")

    grouped = {}
    cases_by_gate = {}
    for row in rows:
        if row["environment"] in unavailable:
            continue
        for gate, cases in row["casesByGate"].items():
            for case in cases:
                identity = (gate, case, row["environment"], row["class"], row["method"], row["owner"])
                item = grouped.setdefault(identity, {"gate": gate, "case": case,
                    "environment": row["environment"], "evidenceClass": row["class"],
                    "method": row["method"], "owner": row["owner"], "rows": []})
                item["rows"].append({"id": row["id"], "issue": row["issue"], "source": row["source"],
                                     "status": row["status"]})
                cases_by_gate.setdefault((gate, case), set()).add(row["environment"])

    groups = []
    for identity in sorted(grouped):
        item = grouped[identity]
        item["rows"].sort(key=lambda row: (row["id"], row["issue"], row["source"]))
        groups.append(item)

    universe = sorted({(gate, case) for row in rows for gate, cases in row["casesByGate"].items()
                       for case in cases})
    cases = []
    for gate, case in universe:
        eligible = [row for row in rows if gate in row["casesByGate"] and case in row["casesByGate"][gate]]
        remaining = [row for row in eligible if row["environment"] not in unavailable]
        methods = sorted({row["method"] for row in eligible})
        classes = sorted({row["class"] for row in eligible})
        remaining_methods = sorted({row["method"] for row in remaining})
        remaining_classes = sorted({row["class"] for row in remaining})
        cases.append({"gate": gate, "case": case,
                      "environments": sorted({row["environment"] for row in eligible}),
                      "unavailableEnvironments": sorted({row["environment"] for row in eligible
                                                          if row["environment"] in unavailable}),
                      "remainingEnvironments": sorted({row["environment"] for row in remaining}),
                      "covered": bool(remaining),
                      "reliesEntirelyOnManual": bool(eligible) and methods == ["manual"],
                      "reliesEntirelyOnFixtureRows": bool(eligible) and classes == ["fixture"],
                      "unavailableWouldRemoveAllCoverage": bool(eligible) and not remaining,
                      "remainingMethods": remaining_methods,
                      "remainingEvidenceClasses": remaining_classes})

    return {"unavailableEnvironments": sorted(unavailable), "groups": groups, "cases": cases}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", action="store_true", help="emit deterministic planned coverage JSON")
    parser.add_argument("--unavailable-environment", action="append", default=[],
                        help="model one unavailable matrix environment; may be repeated")
    args = parser.parse_args(argv)
    if not args.report:
        parser.error("--report is required")
    try:
        sys.path.insert(0, str(ROOT / "scripts" / "verification"))
        from t12_regression_matrix import audit, load, MATRIX
        audited = audit(ROOT, load(ROOT, MATRIX))
        report = build_coverage(audited["rows"], args.unavailable_environment)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Invalid method coverage input: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
