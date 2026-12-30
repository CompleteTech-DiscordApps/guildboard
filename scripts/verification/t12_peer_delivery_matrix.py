"""Account for expected peer projections in offline synthetic T12 trials.

This module compares fixture records only. It does not infer recipient
eligibility, implement a delivery policy, or measure delivery timing or bytes.
"""
from collections import Counter, defaultdict


_SCOPE_FIELDS = ("guild_id", "board_id", "lineage_id")


def _identifier(record, field):
    value = record.get(field)
    if not isinstance(value, str) or not value:
        raise ValueError(field)
    return value


def _scope(record):
    return tuple(_identifier(record, field) for field in _SCOPE_FIELDS)


def _revision(record):
    value = record.get("revision")
    if type(value) is not int or value < 0:
        raise ValueError("revision")
    return value


def _peer(record):
    return _identifier(record, "connection_instance")


def _opaque_records(records, name):
    """Validate separately supplied evidence without deriving it from traffic."""
    result = []
    for record in records:
        if not isinstance(record, dict):
            raise ValueError(name)
        normalized = dict(record)
        normalized["guild_id"], normalized["board_id"], normalized["lineage_id"] = _scope(record)
        normalized["connection_instance"] = _peer(record)
        if "revision" in record:
            normalized["revision"] = _revision(record)
        result.append(normalized)
    return result


def analyze_peer_delivery(accepted_revisions, observed_projections,
                          confirmed_exclusions=(), missing_eligibility=()):
    """Return deterministic fanout accounting for independently supplied rows.

    An accepted row has ``guild_id``, ``board_id``, ``lineage_id``, ``revision``,
    ``expected_recipients`` (connection instance IDs), and ``state_hash``.
    An observation has the same scope, ``revision``, ``connection_instance``,
    ``state_hash`` and ``kind`` (``live`` or ``snapshot``).

    Eligibility is never derived from observations. Confirmed exclusions and
    missing eligibility evidence are returned as separate, unchanged inventories.
    """
    accepted = {}
    accepted_by_scope = defaultdict(dict)
    expected_pairs = set()
    for row in accepted_revisions:
        if not isinstance(row, dict):
            raise ValueError("accepted revision")
        scope = _scope(row)
        revision = _revision(row)
        state_hash = _identifier(row, "state_hash")
        recipients = row.get("expected_recipients")
        if not isinstance(recipients, (list, tuple)):
            raise ValueError("expected_recipients")
        if any(not isinstance(peer, str) or not peer for peer in recipients):
            raise ValueError("expected_recipients")
        if len(set(recipients)) != len(recipients):
            raise ValueError("duplicate expected recipient")
        key = (*scope, revision)
        if key in accepted:
            raise ValueError("duplicate accepted revision")
        normalized = {"guild_id": scope[0], "board_id": scope[1],
                      "lineage_id": scope[2], "revision": revision,
                      "state_hash": state_hash,
                      "expected_recipients": tuple(recipients)}
        accepted[key] = normalized
        accepted_by_scope[scope][revision] = normalized
        expected_pairs.update((*key, peer) for peer in recipients)

    projections = []
    for row in observed_projections:
        if not isinstance(row, dict):
            raise ValueError("observed projection")
        scope = _scope(row)
        revision = _revision(row)
        peer = _peer(row)
        state_hash = _identifier(row, "state_hash")
        kind = row.get("kind")
        if kind not in ("live", "snapshot"):
            raise ValueError("kind")
        projections.append({"scope": scope, "revision": revision,
                            "connection_instance": peer,
                            "state_hash": state_hash, "kind": kind})

    emissions = Counter()
    unexpected = []
    hash_mismatch = []
    valid_projection_by_pair = defaultdict(list)
    for projection in projections:
        scope = projection["scope"]
        revision = projection["revision"]
        peer = projection["connection_instance"]
        key = (*scope, revision)
        pair = (*key, peer)
        accepted_row = accepted.get(key)
        if pair not in expected_pairs:
            unexpected.append({"guild_id": scope[0], "board_id": scope[1],
                               "lineage_id": scope[2], "revision": revision,
                               "connection_instance": peer})
            continue
        emissions[pair] += 1
        if projection["state_hash"] != accepted_row["state_hash"]:
            hash_mismatch.append({"guild_id": scope[0], "board_id": scope[1],
                                  "lineage_id": scope[2], "revision": revision,
                                  "connection_instance": peer})
            continue
        valid_projection_by_pair[pair].append(projection)

    missing = []
    snapshot_catchup = []
    observed_pairs = set()
    for pair in sorted(expected_pairs):
        guild, board, lineage, revision, peer = pair
        matching = valid_projection_by_pair.get(pair, ())
        if matching:
            observed_pairs.add(pair)
            repeat_count = max(0, emissions[pair] - 1)
            if repeat_count:
                # A repeat is an extra emission for an otherwise expected pair.
                pass
            continue
        missing.append({"guild_id": guild, "board_id": board,
                        "lineage_id": lineage, "revision": revision,
                        "connection_instance": peer})
        later = accepted_by_scope[(guild, board, lineage)]
        correct_snapshots = [
            (snapshot_revision, snapshot_row)
            for snapshot_revision, snapshot_row in later.items()
            if snapshot_revision > revision
            and any(item["kind"] == "snapshot"
                    and item["revision"] == snapshot_revision
                    and item["connection_instance"] == peer
                    and item["state_hash"] == snapshot_row["state_hash"]
                    for item in projections)
        ]
        if correct_snapshots:
            snapshot_revision, _ = min(correct_snapshots)
            snapshot_catchup.append({"guild_id": guild, "board_id": board,
                                    "lineage_id": lineage,
                                    "missed_revision": revision,
                                    "connection_instance": peer,
                                    "snapshot_revision": snapshot_revision})

    repeated = []
    for pair, count in sorted(emissions.items()):
        if count > 1:
            guild, board, lineage, revision, peer = pair
            repeated.append({"guild_id": guild, "board_id": board,
                             "lineage_id": lineage, "revision": revision,
                             "connection_instance": peer,
                             "repeat_count": count - 1})

    exclusions = _opaque_records(confirmed_exclusions, "confirmed_exclusions")
    eligibility_gaps = _opaque_records(missing_eligibility, "missing_eligibility")
    return {
        "summary": {
            "expected": len(expected_pairs),
            "observed": len(observed_pairs),
            "missing": len(missing),
            "repeated": sum(row["repeat_count"] for row in repeated),
            "unexpected": len(unexpected),
            "snapshot_catchup": len(snapshot_catchup),
            "hash_mismatch": len(hash_mismatch),
        },
        "missing": missing,
        "repeated": repeated,
        "unexpected": unexpected,
        "snapshot_catchup": snapshot_catchup,
        "hash_mismatch": hash_mismatch,
        "confirmed_exclusions": exclusions,
        "missing_eligibility": eligibility_gaps,
    }
