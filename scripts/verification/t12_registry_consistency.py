"""Compare T12 external registry membership, groups and evidence classes.

Run python3 -I -B scripts/verification/t12_registry_consistency.py from the
checkout, or add --stdin to check a copy of the matrix. Exit codes are 0 for
agreement, 1 for differences and 2 for invalid or unavailable input. This
checks no receipts and makes no support, execution or acceptance decision.
"""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
if __name__ == "__main__":
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(ROOT))

from scripts.verification import t12_receipt_codec as codec

MATRIX = ROOT / "docs/research/t12-validation-matrix.json"
MAX_BYTES = 256 * 1024
NON_EXTERNAL = {"offline", "local", "hosted", "review", "merged"}
# GB-T12.S1 environment families and ADR 0401 evidence levels. Neither
# the observed group nor its codec class may serve as the other's oracle.
FAMILIES = {
    "discord": ("client-at", "real_discord"),
    "vps": ("vps", "real_godaddy"),
}


def compare(rows, external, class_by_row):
    """Use EXTERNAL as the reference for both inventories, preserving repeats."""
    if not isinstance(rows, list):
        raise ValueError("external_rows")
    groups = defaultdict(list)
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("external row")
        codec.token(row.get("id"))
        codec.token(row.get("group"))
        groups[row["id"]].append(row["group"])

    expected = Counter(external)
    classes = class_by_row.keys() - NON_EXTERNAL
    findings = []
    for key in sorted(expected.keys() | groups.keys() | classes):
        def report(issue, **details):
            findings.append({"id": key, "issue": issue, **details})

        for name, inventory in (("matrix", groups), ("classes", classes)):
            if key in expected and key not in inventory:
                report(f"missing_from_{name}")
            elif key not in expected and key in inventory:
                report(f"extra_in_{name}")

        if expected[key] > 1:
            report("duplicate_in_external", count=expected[key])
        observed = groups.get(key, [])
        if len(observed) > 1:
            report("duplicate_in_matrix", count=len(observed))
        if key not in expected:
            continue

        family, _, suffix = key.partition("-")
        if family not in FAMILIES or not suffix:
            report("unknown_family")
            continue
        group, evidence = FAMILIES[family]
        for actual in sorted(set(observed) - {group}):
            report("wrong_group", expected=group, actual=actual)
        if key in classes and class_by_row[key] != evidence:
            report("wrong_class", expected=evidence, actual=class_by_row[key])

    return {
        "scope": "registry consistency only",
        "external": sorted(expected),
        "findings": findings,
        "supportNotes": {"discord-previews": "exploratory", "discord-web-firefox": "undecided"},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stdin", action="store_true", help="read a UTF-8 matrix copy from stdin")
    args = parser.parse_args(argv)
    try:
        if args.stdin:
            data = sys.stdin.buffer.read(MAX_BYTES + 1)
        else:
            with MATRIX.open("rb") as source:
                data = source.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError("matrix size")
        matrix = json.loads(data.decode("utf-8"), object_pairs_hook=codec.unique_object,
                            parse_constant=codec.invalid_constant)
        result = compare(matrix["external_rows"], codec.EXTERNAL, codec.CLASS_BY_ROW)
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        print("Invalid T12 registry input", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2, sort_keys=True))
    return 1 if result["findings"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
