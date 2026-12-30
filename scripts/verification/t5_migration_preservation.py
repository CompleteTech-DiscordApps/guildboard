"""Compare synthetic T5 before/after inventories by logical identity.

The caller supplies two independent table-name to row-list mappings. Physical
row order and additive columns are ignored; results contain counts only.
"""

from collections import Counter

MAX_TABLES = 16
MAX_ROWS_PER_TABLE = 100_000
MAX_TEXT = 512

# Keys and values intentionally follow the current database schema names. Extra
# columns are excluded so an additive expansion does not look like data loss.
TABLES = {
    "boards": (("guild_id", "board_id"),
               ("active_lineage_id", "active_revision", "policy_generation", "lifecycle")),
    "lineages": (("guild_id", "board_id", "lineage_id"),
                 ("origin", "parent_lineage_id", "source_lineage_id", "source_snapshot_id",
                  "initial_revision", "final_revision")),
    "accepted_events": (("guild_id", "board_id", "lineage_id", "revision"),
                        ("actor_user_id", "operation_id", "event_version", "kind", "canonical_payload")),
    "receipts": (("guild_id", "board_id", "lineage_id", "actor_user_id", "operation_id"),
                 ("revision", "policy_generation", "digest_codec", "semantic_digest",
                  "receipt_version", "canonical_receipt")),
    "outbox": (("guild_id", "board_id", "lineage_id", "revision"), ("delivery_state",)),
    "snapshots": (("guild_id", "board_id", "lineage_id", "snapshot_id"),
                  ("cut_revision", "format_version", "state_codec", "canonical_digest",
                   "byte_length", "object_ref", "asset_manifest_digest")),
    "assets": (("guild_id", "board_id", "asset_id"),
               ("content_type", "canonical_digest", "byte_length", "object_ref")),
    "snapshot_assets": (("guild_id", "board_id", "lineage_id", "snapshot_id", "asset_id"), ()),
}
NUMERIC = {"active_revision", "policy_generation", "revision", "digest_codec", "receipt_version",
           "event_version", "cut_revision", "format_version", "state_codec", "byte_length",
           "initial_revision", "final_revision"}
SCOPE = {"guild_id"}


def _exact_int(value):
    if type(value) is int and value >= 0:
        return value
    if type(value) is str and value.isascii() and value.isdecimal():
        return int(value)
    raise ValueError("invalid inventory")


def _text(value):
    if type(value) is not str or not value or len(value) > MAX_TEXT:
        raise ValueError("invalid inventory")
    return value


def _validate(inventory):
    if type(inventory) is not dict or len(inventory) > MAX_TABLES:
        raise ValueError("invalid inventory")
    for table, rows in inventory.items():
        if table not in TABLES or type(rows) is not list or len(rows) > MAX_ROWS_PER_TABLE:
            raise ValueError("invalid inventory")
        keys, values = TABLES[table]
        for row in rows:
            if type(row) is not dict or any(field not in row for field in keys):
                raise ValueError("invalid inventory")
            for field in keys:
                if field in NUMERIC:
                    _exact_int(row[field])
                else:
                    _text(row[field])
            for field in values:
                if field in row and row[field] is not None:
                    if field in NUMERIC:
                        _exact_int(row[field])
                    elif type(row[field]) not in (str, bytes) or len(row[field]) > MAX_TEXT:
                        raise ValueError("invalid inventory")


def _value(field, row):
    value = row.get(field)
    if value is None:
        return None
    return _exact_int(value) if field in NUMERIC else value


def _identity(table, row):
    return tuple(_value(field, row) for field in TABLES[table][0])


def _projection(table, row):
    fields = TABLES[table][0] + TABLES[table][1]
    return tuple((field, _value(field, row)) for field in fields if field in row)


def _natural_identity(table, row):
    # Tenant changes must remain visible even when local IDs and contents match.
    keys = TABLES[table][0]
    return tuple((field, _value(field, row)) for field in keys if field not in SCOPE)


def compare_inventories(before, after):
    """Return bounded discrepancy counts without including any row contents.

    A missing table key means that inventory was omitted. A present empty list
    means the table was inventoried and verified empty.
    """
    _validate(before)
    _validate(after)
    categories = Counter()
    tables = {}
    names = sorted(set(before) | set(after))
    for table in names:
        if table not in before or table not in after:
            categories["omitted_inventory"] += 1
            tables[table] = {"status": "omitted_inventory",
                             "before_rows": len(before.get(table, ())),
                             "after_rows": len(after.get(table, ()))}
            continue
        old, new = before[table], after[table]
        old_ids = [_identity(table, row) for row in old]
        new_ids = [_identity(table, row) for row in new]
        old_counts, new_counts = Counter(old_ids), Counter(new_ids)
        duplicates = sum(count - 1 for count in old_counts.values() if count > 1)
        duplicates += sum(count - 1 for count in new_counts.values() if count > 1)
        if duplicates:
            categories["duplicate_identity"] += duplicates

        old_by_id = {identity: row for identity, row in zip(old_ids, old)}
        new_by_id = {identity: row for identity, row in zip(new_ids, new)}
        old_only = set(old_by_id) - set(new_by_id)
        new_only = set(new_by_id) - set(old_by_id)

        # Pair tenant moves by the same non-scope logical identity. Count the
        # affected rows once, without exposing which IDs moved.
        old_natural = {}
        new_natural = {}
        for identity in old_only:
            old_natural.setdefault(_natural_identity(table, old_by_id[identity]), []).append(identity)
        for identity in new_only:
            new_natural.setdefault(_natural_identity(table, new_by_id[identity]), []).append(identity)
        moved_old, moved_new = set(), set()
        for natural in old_natural.keys() & new_natural.keys():
            left, right = old_natural[natural], new_natural[natural]
            if len(left) == len(right) == 1:
                moved_old.add(left[0])
                moved_new.add(right[0])
        if moved_old:
            categories["scope_mismatch"] += len(moved_old)
        missing = len(old_only - moved_old)
        extra = len(new_only - moved_new)
        if missing:
            categories["missing_row"] += missing
        if extra:
            categories["extra_row"] += extra

        changed = sum(_projection(table, old_by_id[key]) != _projection(table, new_by_id[key])
                      for key in old_by_id.keys() & new_by_id.keys())
        if changed:
            categories["changed_value"] += changed
        tables[table] = {"status": "compared", "before_rows": len(old),
                         "after_rows": len(new), "missing_rows": missing,
                         "extra_rows": extra, "changed_rows": changed,
                         "duplicate_identities": duplicates,
                         "scope_mismatches": len(moved_old)}
    clean = {name: count for name, count in sorted(categories.items()) if count}
    return {"preserved": not clean, "categories": clean, "tables": tables}


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("invalid inventory")
        result[key] = value
    return result


def main():
    """Read one bounded JSON comparison from stdin and print count-only JSON."""
    import json
    import sys

    raw = sys.stdin.buffer.read(20 * 1024 * 1024 + 1)
    if len(raw) > 20 * 1024 * 1024:
        raise ValueError("invalid inventory")
    document = json.loads(
        raw, object_pairs_hook=_unique_object,
        parse_constant=lambda _value: (_ for _ in ()).throw(ValueError("invalid inventory")),
    )
    if type(document) is not dict or set(document) != {"before", "after"}:
        raise ValueError("invalid inventory")
    sys.stdout.write(json.dumps(compare_inventories(document["before"], document["after"]),
                                 sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
