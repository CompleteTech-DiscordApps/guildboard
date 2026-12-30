#!/usr/bin/env python3
"""Review declared version impact across independently versioned surfaces."""

import argparse
import json
import re
import sys

if __package__:
    from scripts.release.compare_versions import compare_precedence, parse_version
else:
    from compare_versions import compare_precedence, parse_version

LIMIT = 256 * 1024
MAX_SURFACES = 64
CATEGORIES = {"correction", "addition", "deprecation", "incompatible", "metadata"}
MINIMUM = {"correction": "patch", "addition": "minor", "deprecation": "minor",
           "incompatible": "major"}
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\Z")


class InvalidInventory(ValueError):
    """Input is malformed, unsupported, or outside the declared bounds."""


def _unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise InvalidInventory
    return result


def _text(value, maximum=512):
    return (type(value) is str and 0 < len(value) <= maximum
            and value.isprintable() and bool(value.strip()))


def _ref(value):
    return (_text(value, 256) and not value.startswith("/")
            and ".." not in value.split("/") and "\\" not in value
            and all(re.fullmatch(r"[A-Za-z0-9_.-]+", part) for part in value.split("/")))


def _minimum(categories):
    rank = {"patch": 1, "minor": 2, "major": 3}
    requirements = [MINIMUM[item] for item in categories if item in MINIMUM]
    return max(requirements, key=rank.get) if requirements else None


def _meets(old, candidate, required):
    if required == "major":
        return candidate.core[0] > old.core[0]
    if required == "minor":
        return (candidate.core[0] > old.core[0]
                or candidate.core[0] == old.core[0] and candidate.core[1] > old.core[1])
    return (candidate.core[0] > old.core[0]
            or candidate.core[0] == old.core[0] and candidate.core[1] > old.core[1]
            or candidate.core[:2] == old.core[:2] and candidate.core[2] > old.core[2])


def assess_inventory(inventory):
    """Return findings for a bounded synthetic inventory; make no compatibility inference."""
    if type(inventory) is not dict or inventory.keys() != {"surfaces"}:
        raise InvalidInventory
    rows = inventory["surfaces"]
    if type(rows) is not list or not 1 <= len(rows) <= MAX_SURFACES:
        raise InvalidInventory
    names = set()
    output = {"surfaces": [], "insufficient_bumps": [],
              "disclosures": {"pre_1_0": [], "prerelease": []},
              "missing_product_impact": [], "incomplete_deprecation_guidance": []}
    required_fields = {"name", "old_version", "candidate_version", "changes",
                       "affected_consumers", "product_impact"}
    optional_fields = {"migration_reference", "replacement", "migration_steps", "recovery_options"}
    for row in rows:
        if type(row) is not dict or not required_fields <= row.keys() or row.keys() - required_fields - optional_fields:
            raise InvalidInventory
        name = row["name"]
        if type(name) is not str or not NAME.fullmatch(name) or name in names:
            raise InvalidInventory
        names.add(name)
        try:
            old = parse_version(row["old_version"])
            candidate = parse_version(row["candidate_version"])
        except (TypeError, ValueError):
            raise InvalidInventory from None
        changes = row["changes"]
        consumers = row["affected_consumers"]
        if (type(changes) is not list or not changes or len(changes) > len(CATEGORIES)
                or any(type(item) is not str or item not in CATEGORIES for item in changes)
                or len(set(changes)) != len(changes)
                or type(consumers) is not list or len(consumers) > 64
                or any(not _text(item, 128) for item in consumers)
                or len(set(consumers)) != len(consumers)):
            raise InvalidInventory
        for field in optional_fields & row.keys():
            value = row[field]
            if field == "migration_reference":
                if not _ref(value):
                    raise InvalidInventory
            elif value is not None and (type(value) is not str or len(value) > 512
                                        or not value.isprintable()):
                raise InvalidInventory
        required = _minimum(changes)
        stable_old = old.core[0] >= 1 and old.prerelease is None
        precedence = compare_precedence(old, candidate)
        if stable_old and required and not _meets(old, candidate, required):
            output["insufficient_bumps"].append(
                {"surface": name, "required": required, "candidate": candidate.text})
        if old.core[0] == 0 or candidate.core[0] == 0:
            output["disclosures"]["pre_1_0"].append(name)
        if old.prerelease is not None or candidate.prerelease is not None:
            output["disclosures"]["prerelease"].append(name)
        if any(item != "metadata" for item in changes) and consumers and not _text(row["product_impact"]):
            output["missing_product_impact"].append(name)
        if "deprecation" in changes:
            missing = []
            if not _ref(row.get("migration_reference")):
                missing.append("migration_reference")
            for field in ("replacement", "migration_steps", "recovery_options"):
                if not _text(row.get(field)):
                    missing.append(field)
            if missing:
                output["incomplete_deprecation_guidance"].append({"surface": name, "missing": missing})
        if precedence == 0:
            precedence_text = "equal precedence (metadata does not increase precedence)"
        elif precedence < 0:
            precedence_text = "increased"
        else:
            precedence_text = "decreased"
        output["surfaces"].append({"name": name, "precedence": precedence_text,
                                  "declared_changes": changes,
                                  "affected_consumers": consumers})
    return output


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", nargs="?", help="JSON file (default: stdin)")
    args = parser.parse_args(argv)
    try:
        if args.inventory:
            with open(args.inventory, "rb") as source:
                raw = source.read(LIMIT + 1)
        else:
            raw = sys.stdin.buffer.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise InvalidInventory
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_object)
        result = assess_inventory(data)
    except (OSError, UnicodeError, json.JSONDecodeError, InvalidInventory, RecursionError):
        parser.exit(2, f"{parser.prog}: invalid inventory\n")
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
