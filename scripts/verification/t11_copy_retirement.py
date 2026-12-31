"""Preview backup-copy retirements against synthetic restore-point inventories."""

from collections.abc import Mapping


class RetirementInputError(ValueError):
    """Input does not describe a valid synthetic retention inventory."""


def preview_retirements(restore_points, copies, retire_inventory_ids, retention_obligations=()):
    """Return deterministic coverage evidence without touching the filesystem.

    Each copy record has a globally unique inventory identity and one or more
    member references. A reference names a restore point, copy-set identity and
    required member. All required members must survive in one set. Names are
    labels within destinations; retention obligations are inventory identities.
    """
    points = _records(restore_points, "restore points")
    copy_records = _records(copies, "copies")
    retire_ids = _id_set(retire_inventory_ids, "retirement list")
    obligations = _id_set(retention_obligations, "retention obligations")

    point_members = {}
    for point in points:
        _fields(point, {"id", "required_members"}, "restore point")
        point_id = _identifier(point["id"], "restore point id")
        if point_id in point_members:
            raise RetirementInputError("duplicate restore point id")
        members = _string_set(point["required_members"], "required members")
        if not members:
            raise RetirementInputError("restore point requires members")
        point_members[point_id] = members

    inventory_ids = set()
    normalized = []
    for copy in copy_records:
        _fields(copy, {"inventory_id", "destination", "name", "available", "members"}, "copy")
        inventory_id = _identifier(copy["inventory_id"], "inventory id")
        if inventory_id in inventory_ids:
            raise RetirementInputError("duplicate inventory id")
        inventory_ids.add(inventory_id)
        _identifier(copy["destination"], "destination")
        _identifier(copy["name"], "copy name")
        if type(copy["available"]) is not bool:
            raise RetirementInputError("invalid availability")
        if not isinstance(copy["members"], (list, tuple)) or not copy["members"]:
            raise RetirementInputError("invalid copy members")
        entries = []
        for entry in copy["members"]:
            if not isinstance(entry, Mapping):
                raise RetirementInputError("invalid copy member")
            _fields(entry, {"restore_point", "copy_set", "member"}, "copy member")
            point_id = _identifier(entry["restore_point"], "copy restore point id")
            set_id = _identifier(entry["copy_set"], "copy set id")
            member = _identifier(entry["member"], "copy member")
            if point_id not in point_members or member not in point_members[point_id]:
                raise RetirementInputError("unexpected copy member")
            ref = (point_id, set_id, member)
            if ref in entries:
                raise RetirementInputError("duplicate copy member")
            entries.append(ref)
        normalized.append((inventory_id, copy["available"], entries))

    if not retire_ids <= inventory_ids:
        raise RetirementInputError("unknown retirement inventory id")
    if not obligations <= inventory_ids:
        raise RetirementInputError("unknown retention obligation")

    results = []
    for point_id in sorted(point_members):
        required = point_members[point_id]
        available_sets = {}
        surviving_sets = {}
        for inventory_id, available, entries in normalized:
            for entry_point, set_id, member in entries:
                if entry_point != point_id or not available:
                    continue
                available_sets.setdefault(set_id, set()).add(member)
                if inventory_id not in retire_ids:
                    surviving_sets.setdefault(set_id, set()).add(member)
        had_complete = any(required <= members for members in available_sets.values())
        complete = any(required <= members for members in surviving_sets.values())
        if complete:
            status = "covered"
        elif had_complete:
            status = "known_loss"
        else:
            status = "missing_evidence"
        results.append({"restore_point": point_id, "status": status})

    return {
        "points": results,
        "retention_obligations_retired": sorted(retire_ids & obligations),
        "retired_inventory_ids": sorted(retire_ids),
    }


def _records(value, label):
    if not isinstance(value, (list, tuple)) or any(not isinstance(item, Mapping) for item in value):
        raise RetirementInputError("invalid " + label)
    return list(value)


def _fields(record, expected, label):
    if set(record) != expected:
        raise RetirementInputError("invalid " + label + " fields")


def _identifier(value, label):
    if not isinstance(value, str) or not value or value.strip() != value:
        raise RetirementInputError("invalid " + label)
    return value


def _string_set(value, label):
    if not isinstance(value, (list, tuple, set, frozenset)):
        raise RetirementInputError("invalid " + label)
    result = set()
    for item in value:
        item = _identifier(item, label)
        if item in result:
            raise RetirementInputError("duplicate " + label)
        result.add(item)
    return result


def _id_set(value, label):
    return _string_set(value, label)
