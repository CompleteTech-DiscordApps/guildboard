#!/usr/bin/env python3
"""List planning clauses without scoped observation mappings as JSON.

From the repository root, run:
    python3 -B scripts/verification/t12_unmapped_requirements.py
    python3 -B scripts/verification/t12_unmapped_requirements.py --gate GB-T13.G3 --workstream T12

Either exact filter can be used alone. Known filters with no matching clauses
produce an empty groups list. Groups sort by gate and workstream ID, and clauses
follow their numeric source index. Issue-level links are planning references.
Evidence stays pending for every listed clause.
"""
import argparse
import json
import sys

if __package__:
    from . import t12_regression_matrix as matrix
else:
    import t12_regression_matrix as matrix


def group_requirements(report, gate=None, workstream=None):
    requirements = report["requirements"]
    if gate is not None and gate not in report["gates"]:
        raise ValueError(f"unknown --gate {gate!r}")
    if workstream is not None and workstream not in {r["workstream"] for r in requirements}:
        raise ValueError(f"unknown --workstream {workstream!r}")

    grouped = {}
    for row in requirements:
        if row["scopeMappingStatus"] != "unmapped":
            continue
        if gate is not None and row["gate"] != gate:
            continue
        if workstream is not None and row["workstream"] != workstream:
            continue
        key = row["gate"], row["workstream"]
        grouped.setdefault(key, []).append({
            "source": row["source"],
            "feature": row["feature"],
            "text": row["text"],
            "verification": row["verification"],
            "handoffIssue": {k: row["handoffIssue"][k] for k in ("id", "url")},
            "observationLinks": "issue-level" if row["issueLevelObservationLinks"] else "none",
            "scopeEvidenceStatus": row["scopeEvidenceStatus"],
        })
    groups = []
    for (gate_id, workstream_id), rows in sorted(grouped.items()):
        rows.sort(key=lambda row: int(row["source"].rsplit("/", 1)[1]))
        groups.append({"gate": gate_id, "workstream": workstream_id, "requirements": rows})
    return {"groups": groups}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0], allow_abbrev=False)
    parser.add_argument("--gate", help="exact release gate ID, e.g. GB-T13.G3")
    parser.add_argument("--workstream", help="exact planning workstream ID, e.g. T12")
    args = parser.parse_args(argv)
    try:
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        selected = group_requirements(report, args.gate, args.workstream)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Cannot report unmapped requirements: {error}", file=sys.stderr)
        return 1
    print(json.dumps(selected, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
