"""Compare decoded export records with an authorized, single-cut inventory.

This is an offline verifier for already-decoded synthetic records. It does not
read export bytes or access a service. Results contain aggregate counts only.
"""

from collections import Counter


class InvalidRecord(ValueError):
    """A record is malformed or carries fields outside the accepted shape."""


_ENVELOPE_KEYS = {"cut", "boards"}
_INVENTORY_KEYS = _ENVELOPE_KEYS | {"complete", "assets"}
_BOARD_KEYS = {"board_id", "revision", "identity", "references"}
_REFERENCE_KEYS = {"scope_id", "asset_id", "version"}
_ASSET_KEYS = {"scope_id", "asset_id", "version"}


def _object(value, keys, label):
    if not isinstance(value, dict) or set(value) != keys:
        raise InvalidRecord(f"invalid {label} record shape")
    return value


def _token(value, label):
    if not isinstance(value, str) or not value:
        raise InvalidRecord(f"invalid {label}")
    return value


def _counter_references(rows, label):
    if not isinstance(rows, list):
        raise InvalidRecord(f"invalid {label} list")
    result = Counter()
    for row in rows:
        row = _object(row, _REFERENCE_KEYS, label)
        scope = _token(row["scope_id"], label)
        asset = _token(row["asset_id"], label)
        version = row["version"]
        if type(version) is not int or version < 0:
            raise InvalidRecord(f"invalid {label} version")
        result[(scope, asset, version)] += 1
    return result


def _boards(rows, label):
    if not isinstance(rows, list):
        raise InvalidRecord(f"invalid {label} list")
    result = {}
    for row in rows:
        row = _object(row, _BOARD_KEYS, label)
        board_id = _token(row["board_id"], label)
        revision = row["revision"]
        if type(revision) is not int or revision < 0:
            raise InvalidRecord(f"invalid {label} revision")
        identity = _token(row["identity"], label)
        if board_id in result:
            raise InvalidRecord(f"duplicate {label} record")
        result[board_id] = (revision, identity,
                            _counter_references(row["references"], label))
    return result


def _asset_versions(rows):
    if not isinstance(rows, list):
        raise InvalidRecord("invalid asset inventory list")
    result = {}
    for row in rows:
        row = _object(row, _ASSET_KEYS, "asset inventory")
        scope = _token(row["scope_id"], "asset inventory")
        asset = _token(row["asset_id"], "asset inventory")
        version = row["version"]
        if type(version) is not int or version < 0:
            raise InvalidRecord("invalid asset inventory version")
        key = (scope, asset)
        if key in result:
            raise InvalidRecord("duplicate asset inventory record")
        result[key] = version
    return result


def compare_export(observed, authorized):
    """Return privacy-safe aggregate differences for two decoded records.

    `authorized` must explicitly state whether its board and asset inventories
    are complete. A matching partial inventory never produces agreement.
    """
    observed = _object(observed, _ENVELOPE_KEYS, "observed export")
    authorized = _object(authorized, _INVENTORY_KEYS, "authorized inventory")
    observed_cut = observed["cut"]
    authorized_cut = authorized["cut"]
    if type(observed_cut) is not int or observed_cut < 0:
        raise InvalidRecord("invalid observed cut")
    if type(authorized_cut) is not int or authorized_cut < 0:
        raise InvalidRecord("invalid authorized cut")
    complete = authorized["complete"]
    if type(complete) is not bool:
        raise InvalidRecord("invalid completeness marker")

    observed_boards = _boards(observed["boards"], "observed board")
    authorized_boards = _boards(authorized["boards"], "authorized board")
    assets = _asset_versions(authorized["assets"])

    counts = {
        "omitted_boards": 0,
        "extra_boards": 0,
        "changed_boards": 0,
        "omitted_references": 0,
        "unreferenced_extras": 0,
        "wrong_scope_substitutions": 0,
        "stale_versions": 0,
        "incomplete_assets": 0,
    }

    for board_id, (revision, identity, refs) in authorized_boards.items():
        actual = observed_boards.get(board_id)
        if actual is None:
            counts["omitted_boards"] += 1
            counts["omitted_references"] += sum(refs.values())
            continue
        actual_revision, actual_identity, actual_refs = actual
        if (actual_revision, actual_identity) != (revision, identity):
            counts["changed_boards"] += 1
        missing = refs - actual_refs
        extra = actual_refs - refs
        counts["omitted_references"] += sum(missing.values())
        counts["unreferenced_extras"] += sum(extra.values())

    all_actual_refs = Counter()
    for board_id, (_, _, refs) in observed_boards.items():
        if board_id not in authorized_boards:
            counts["extra_boards"] += 1
            counts["unreferenced_extras"] += sum(refs.values())
        all_actual_refs.update(refs)

    asset_ids = {asset for _, asset in assets}
    for (scope, asset, version), uses in all_actual_refs.items():
        authorized_version = assets.get((scope, asset))
        if authorized_version is None:
            # The exact pair is absent, so any matching ID is in another scope.
            if asset in asset_ids:
                counts["wrong_scope_substitutions"] += uses
            else:
                counts["incomplete_assets"] += uses
        elif version != authorized_version:
            counts["stale_versions"] += uses

    referenced_assets = {(scope, asset) for scope, asset, _ in all_actual_refs}
    counts["unreferenced_extras"] += len(set(assets) - referenced_assets)

    same_cut = observed_cut == authorized_cut
    agrees = (complete and same_cut and not any(counts.values()))
    return {
        "agrees": agrees,
        "inventory_complete": complete,
        "same_cut": same_cut,
        "counts": counts,
    }
