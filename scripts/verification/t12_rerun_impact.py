#!/usr/bin/env python3
"""Compare two synthetic T12 observation-row inventories without qualifying them."""

import argparse
import json
import sys
from pathlib import Path


IDENTITY_FIELDS = ("requirement", "gate", "row")
COMPARE_FIELDS = ("candidate", "fixture", "environment", "build", "policy", "prerequisites")
HANDOFF_FIELDS = ("result", "owner", "rerun_entry_point", "expected_observations")
METADATA_FIELDS = COMPARE_FIELDS + ("owner", "rerun_entry_point", "expected_observations")
ALLOWED_FIELDS = set(IDENTITY_FIELDS + COMPARE_FIELDS + HANDOFF_FIELDS)


def fail(message):
    raise ValueError(message)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def reject_constant(value):
    fail(f"invalid JSON constant: {value}")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"),
                      object_pairs_hook=unique_object, parse_constant=reject_constant)


def valid_value(field, value):
    if field == "prerequisites" or field == "expected_observations":
        return isinstance(value, list) and all(isinstance(item, str) and item for item in value)
    return isinstance(value, str) and bool(value.strip())


def indexed_inventory(document, label):
    if not isinstance(document, dict) or set(document) != {"rows"} or not isinstance(document["rows"], list):
        fail(f"{label}: expected an object with only a rows array")
    indexed = {}
    candidates = set()
    for index, row in enumerate(document["rows"]):
        if not isinstance(row, dict):
            fail(f"{label} row {index}: expected an object")
        unknown = set(row) - ALLOWED_FIELDS
        if unknown:
            fail(f"{label} row {index}: unknown fields {sorted(unknown)}")
        for field in IDENTITY_FIELDS:
            if not valid_value(field, row.get(field)):
                fail(f"{label} row {index}: missing or invalid {field}")
        for field in COMPARE_FIELDS + HANDOFF_FIELDS:
            if field in row and not valid_value(field, row[field]):
                fail(f"{label} row {index}: invalid {field}")
        key = tuple(row[field] for field in IDENTITY_FIELDS)
        if key in indexed:
            fail(f"{label}: duplicate row identity {key}")
        indexed[key] = row
        if "candidate" in row:
            candidates.add(row["candidate"])
    if len(candidates) > 1:
        fail(f"{label}: candidate must be consistent across the inventory")
    return indexed


def display_key(key):
    return dict(zip(IDENTITY_FIELDS, key))


def incomplete_fields(row):
    return [field for field in METADATA_FIELDS if field not in row]


def row_report(key, previous, proposed, change_kind, changed_fields):
    prev = previous or {}
    curr = proposed or {}
    candidate_changed = "candidate" in changed_fields
    return {
        "key": display_key(key),
        "change": change_kind,
        "invalidation_scope": "candidate_wide" if candidate_changed else "row",
        "changed_fields": sorted(changed_fields),
        "previous": {field: prev.get(field) for field in COMPARE_FIELDS + HANDOFF_FIELDS},
        "proposed": {field: curr.get(field) for field in COMPARE_FIELDS + HANDOFF_FIELDS},
        "incomplete_metadata": {
            side: incomplete_fields(row) if row is not None else list(METADATA_FIELDS + ("result",))
            for side, row in (("previous", previous), ("proposed", proposed))
            if row is None or incomplete_fields(row) or "result" not in row
        },
        "execution_credit": "none",
    }


def compare(previous_document, proposed_document):
    previous = indexed_inventory(previous_document, "previous")
    proposed = indexed_inventory(proposed_document, "proposed")
    affected = []
    incomplete = []
    unchanged = 0
    for key in sorted(set(previous) | set(proposed)):
        old, new = previous.get(key), proposed.get(key)
        for side, row in (("previous", old), ("proposed", new)):
            if row is not None:
                missing = incomplete_fields(row) + ([] if "result" in row else ["result"])
                if missing:
                    incomplete.append({"key": display_key(key), "side": side, "fields": missing})
        if old is None:
            affected.append(row_report(key, None, new, "new_required", COMPARE_FIELDS))
            continue
        if new is None:
            affected.append(row_report(key, old, None, "removed", COMPARE_FIELDS))
            continue
        changed = [field for field in COMPARE_FIELDS if old.get(field) != new.get(field)]
        if changed:
            affected.append(row_report(key, old, new, "changed", changed))
        else:
            unchanged += 1
    affected.sort(key=lambda item: tuple(item["key"][field] for field in IDENTITY_FIELDS))
    incomplete.sort(key=lambda item: (tuple(item["key"][field] for field in IDENTITY_FIELDS), item["side"]))
    candidate_wide = any("candidate" in row["changed_fields"] for row in affected)
    return {
        "schema": "t12-rerun-impact-v1",
        "counts": {
            "previous_rows": len(previous),
            "proposed_rows": len(proposed),
            "affected_rows": len(affected),
            "unchanged_rows": unchanged,
            "removed_rows": sum(row["change"] == "removed" for row in affected),
            "new_required_rows": sum(row["change"] == "new_required" for row in affected),
        },
        "candidate_wide_invalidation": candidate_wide,
        "affected_rows": affected,
        "incomplete_metadata": incomplete,
        "gate_eligibility": "not_evaluated",
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", required=True, help="previous synthetic inventory JSON")
    parser.add_argument("--proposed", required=True, help="proposed synthetic inventory JSON")
    parser.add_argument("--output", help="write report JSON here instead of stdout")
    args = parser.parse_args(argv)
    try:
        report = compare(read_json(args.previous), read_json(args.proposed))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as exc:
        print(f"INVALID_INPUT: {exc}", file=sys.stderr)
        return 2
    output = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    if args.output:
        Path(args.output).write_text(output, encoding="utf-8")
    else:
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
