"""Synthetic T5 checkpoint-history visibility observer.

This compares independently supplied scoped snapshot metadata with individually
observed pages. It is fixture evidence only; it defines no cursor or product API.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Checkpoint:
    guild_id: str
    board_id: str
    lineage_id: str
    snapshot_id: str
    cut_revision: int
    format_version: int
    codec_version: int
    canonical_digest: str
    byte_length: int
    object_ref: str
    label: str | None = None
    actor_ref: str | None = None


@dataclass(frozen=True)
class Page:
    cut_revision: int
    fields: frozenset[str]
    entries: tuple[Checkpoint, ...]
    read_access_current: bool = True


FIELDS = frozenset({
    "snapshot_id", "cut_revision", "format_version", "codec_version",
    "canonical_digest", "byte_length", "label", "actor_ref",
})
_PRIVATE_FIELDS = frozenset({"object_ref"})
_KEYS = ("guild_id", "board_id", "lineage_id", "snapshot_id")


def _valid_checkpoint(item):
    return (type(item) is Checkpoint
            and all(type(getattr(item, name)) is str and getattr(item, name)
                    for name in (*_KEYS, "canonical_digest"))
            and (item.object_ref is None or (type(item.object_ref) is str and bool(item.object_ref)))
            and type(item.cut_revision) is int and item.cut_revision >= 0
            and type(item.format_version) is int and item.format_version > 0
            and type(item.codec_version) is int and item.codec_version > 0
            and type(item.byte_length) is int and item.byte_length >= 0
            and (item.label is None or (type(item.label) is str and bool(item.label)))
            and (item.actor_ref is None or (type(item.actor_ref) is str and bool(item.actor_ref))))


def observe_history(inventory, pages, *, scope, cut_revision, authorized_fields):
    """Compare pages with a complete independent inventory captured at ``cut_revision``.

    Inventory rows newer than the cut are ignored. Page coverage is combined in
    arrival order; repeated stable scoped identities, omissions, scope leaks,
    private object references, and stale access are reported without exposing
    object reference values. Only explicitly authorized fields are compared.
    """
    result = {"evidenceClass": "fixture", "status": "invalid_input", "issues": ()}
    if (type(inventory) is not tuple or type(pages) is not tuple
            or type(scope) is not tuple or len(scope) != 3
            or any(type(x) is not str or not x for x in scope)
            or type(cut_revision) is not int or cut_revision < 0
            or type(authorized_fields) is not frozenset
            or not authorized_fields <= FIELDS
            or any(not _valid_checkpoint(row) or not row.object_ref for row in inventory)
            or any(type(page) is not Page or type(page.cut_revision) is not int
                   or type(page.fields) is not frozenset or type(page.entries) is not tuple
                   or type(page.read_access_current) is not bool
                   or any(not _valid_checkpoint(row) for row in page.entries)
                   for page in pages)):
        return result

    expected = {}
    issues = []
    for item in inventory:
        if (item.guild_id, item.board_id, item.lineage_id) != scope:
            issues.append("foreign_inventory")
            continue
        if item.cut_revision <= cut_revision:
            key = tuple(getattr(item, name) for name in _KEYS)
            if key in expected:
                issues.append("repeated_inventory")
            expected[key] = item

    seen = set()
    for page in pages:
        if page.cut_revision != cut_revision or page.fields != authorized_fields:
            issues.append("page_contract_mismatch")
        if not page.read_access_current:
            issues.append("released_after_access_loss")
        for item in page.entries:
            if item.object_ref:
                issues.append("private_object_reference")
            if (item.guild_id, item.board_id, item.lineage_id) != scope:
                issues.append("foreign_checkpoint")
                continue
            key = tuple(getattr(item, name) for name in _KEYS)
            if key in seen:
                issues.append("repeated_checkpoint")
            seen.add(key)
            if key not in expected:
                issues.append("foreign_checkpoint")
                continue
            wanted = expected[key]
            if any(getattr(item, name) != getattr(wanted, name) for name in authorized_fields):
                issues.append("metadata_mismatch")
            # Labels and attribution describe an authorized named checkpoint;
            # absence of both remains an unnamed automatic snapshot.
            if ({"label", "actor_ref"} <= authorized_fields
                    and (item.label is None) != (item.actor_ref is None)):
                issues.append("checkpoint_attribution_mismatch")

    if set(expected) - seen:
        issues.append("missing_checkpoint")
    unique = tuple(dict.fromkeys(issues))
    return {"evidenceClass": "fixture", "status": "visible" if not unique else "invalid_history",
            "issues": unique}
