"""Report missing and misplaced fields in synthetic T12 environment inventories.

This is a local preflight over planned matrix fields. It does not qualify
evidence, establish platform support, or advance a release gate.

Input JSON has the shape ``{"rows": [{"id": "discord-win", "fields":
["app-build-sdk"]}]}``. Pass a file path or ``-`` (the default) for stdin.
"""
import argparse
import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "docs/research/t12-validation-matrix.json"


def load_registry(path=MATRIX):
    """Return external rows in source order and each row's evidence order."""
    with path.open(encoding="utf-8") as source:
        matrix = json.load(source)
    rows = matrix["external_rows"]
    if type(rows) is not list:
        raise ValueError("invalid registry")
    registry = []
    seen = set()
    for row in rows:
        row_id = row["id"]
        fields = row["required_evidence"]
        if (type(row_id) is not str or not row_id or row_id in seen
                or type(fields) is not list or not fields
                or any(type(field) is not str or not field for field in fields)
                or len(fields) != len(set(fields))):
            raise ValueError("invalid registry")
        seen.add(row_id)
        registry.append((row_id, tuple(fields)))
    if not registry:
        raise ValueError("invalid registry")
    return tuple(registry)


def _parse_inventory(inventory):
    if type(inventory) is not dict or set(inventory) != {"rows"} or type(inventory["rows"]) is not list:
        raise ValueError("invalid inventory")
    parsed = []
    row_ids = set()
    for item in inventory["rows"]:
        if type(item) is not dict or set(item) != {"id", "fields"}:
            raise ValueError("invalid inventory")
        row_id, fields = item["id"], item["fields"]
        if type(row_id) is not str or not row_id or type(fields) is not list:
            raise ValueError("invalid inventory")
        if row_id in row_ids or any(type(field) is not str or not field for field in fields):
            raise ValueError("invalid inventory")
        row_ids.add(row_id)
        parsed.append((row_id, fields))
    return parsed


def audit(inventory, registry=None):
    """Compare observed names per row, preserving canonical registry order."""
    registry = load_registry() if registry is None else tuple(registry)
    parsed = _parse_inventory(inventory)
    registered_rows = dict(registry)
    field_rows = {}
    field_order = []
    for row_id, fields in registry:
        for field in fields:
            if field not in field_rows:
                field_rows[field] = []
                field_order.append(field)
            field_rows[field].append(row_id)

    observed_rows = {row_id: fields for row_id, fields in parsed}
    row_reports = []
    unknown_rows = []
    for row_id, observed in parsed:
        if row_id not in registered_rows:
            unknown_rows.append({"id": row_id, "fields": list(observed)})

    for row_id, required in registry:
        observed = observed_rows.get(row_id, [])
        counts = {field: observed.count(field) for field in set(observed)}
        missing = [field for field in required if counts.get(field, 0) == 0]
        duplicate_order = [field for field in field_order if counts.get(field, 0) > 1]
        duplicate_order.extend(field for field in observed
                               if field not in field_rows and counts.get(field, 0) > 1
                               and field not in duplicate_order)
        duplicates = [
            {"field": field, "count": counts[field]}
            for field in duplicate_order
        ]
        unknown = [field for field in observed if field not in field_rows]
        misplaced = [
            {"field": field, "expected_rows": field_rows[field]}
            for field in field_order
            if field in counts and field not in required
        ]
        row_reports.append({
            "id": row_id,
            "missing": missing,
            "duplicate": duplicates,
            "unknown": unknown,
            "misplaced": misplaced,
        })

    return {
        "evidence_level": "synthetic-inventory-preflight",
        "qualifies_evidence": False,
        "advances_gate": False,
        "rows": row_reports,
        "unknown_rows": unknown_rows,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", nargs="?", default="-", help="JSON inventory path, or - for stdin")
    options = parser.parse_args(argv)
    try:
        if options.inventory == "-":
            inventory = json.load(sys.stdin)
        else:
            with open(options.inventory, encoding="utf-8") as source:
                inventory = json.load(source)
        result = audit(inventory)
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError, KeyError, TypeError):
        print("Invalid environment inventory or registry.", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
