"""Bounded synthetic observer for the T5 at-least-once outbox handoff.

The analyzer consumes only caller-supplied records. It does not connect to SQL,
transport, Discord, or a running Guildboard service.
"""

from collections import Counter, defaultdict


def _revision(value, field):
    if type(value) is not int or value < 0:
        raise ValueError(field)
    return value


def _record(row, fields, name):
    if not isinstance(row, dict) or set(row) != set(fields):
        raise ValueError(name)
    for field in fields:
        if field == "revision":
            continue
        value = row[field]
        if not isinstance(value, str) or not value:
            raise ValueError(name + "." + field)


def _missing_ranges(start, end, present):
    """Return inclusive missing ranges in (start, end] without scanning it."""
    result = []
    cursor = start + 1
    for revision in sorted(present):
        if revision < cursor:
            continue
        if revision > end:
            break
        if revision > cursor:
            result.append([cursor, revision - 1])
        cursor = revision + 1
    if cursor <= end:
        result.append([cursor, end])
    return result


def analyze(event_inventory, observations, recipients, complete_coverage,
            after_revision, through_revision):
    """Compare recipient deliveries against a complete committed revision interval.

    The interval is (after_revision, through_revision]. `recipients` contains
    `(guild_id, board_id, lineage_id, recipient_id)` tuples. Entries in
    `complete_coverage` use the same shape and certify that recipient observation
    coverage is complete for this entire interval. Missing observations are
    proven gaps only for certified recipient tuples; otherwise they remain
    explicitly uncertain. Each inventory row has guild_id, board_id, lineage_id,
    revision, event_id, and payload_digest. Each observation adds recipient_id.
    """
    after_revision = _revision(after_revision, "after_revision")
    through_revision = _revision(through_revision, "through_revision")
    if through_revision < after_revision:
        raise ValueError("revision interval")

    inventory_fields = ("guild_id", "board_id", "lineage_id", "revision",
                        "event_id", "payload_digest")
    observation_fields = inventory_fields + ("recipient_id",)
    by_scope = defaultdict(lambda: defaultdict(set))
    observation_counts = defaultdict(Counter)
    seen_scopes = set()
    for row in event_inventory:
        _record(row, inventory_fields, "event_inventory")
        revision = _revision(row["revision"], "event_inventory.revision")
        if not after_revision < revision <= through_revision:
            continue
        scope = (row["guild_id"], row["board_id"], row["lineage_id"])
        by_scope[scope][revision].add((row["event_id"], row["payload_digest"]))
        seen_scopes.add(scope)

    expected_recipients = set()
    for item in recipients:
        if (not isinstance(item, (tuple, list)) or len(item) != 4
                or any(not isinstance(v, str) or not v for v in item)):
            raise ValueError("recipients")
        expected_recipients.add(tuple(item))
        seen_scopes.add(tuple(item[:3]))

    covered = set()
    for item in complete_coverage:
        if (not isinstance(item, (tuple, list)) or len(item) != 4
                or any(not isinstance(v, str) or not v for v in item)):
            raise ValueError("complete_coverage")
        covered.add(tuple(item))

    foreign_observations = 0
    for row in observations:
        _record(row, observation_fields, "observations")
        revision = _revision(row["revision"], "observations.revision")
        if not after_revision < revision <= through_revision:
            continue
        scope = (row["guild_id"], row["board_id"], row["lineage_id"])
        recipient_key = scope + (row["recipient_id"],)
        if recipient_key not in expected_recipients:
            foreign_observations += 1
            continue
        observation_counts[recipient_key][revision, row["event_id"],
                                         row["payload_digest"]] += 1
        seen_scopes.add(scope)

    results = []
    for scope in sorted(seen_scopes):
        guild_id, board_id, lineage_id = scope
        revisions = by_scope.get(scope, {})
        inventory_gaps = _missing_ranges(after_revision, through_revision, revisions)
        inconsistent = []
        for revision, variants in sorted(revisions.items()):
            if len(variants) > 1:
                inconsistent.append({"revision": revision,
                                     "records": [list(v) for v in sorted(variants)]})
        recipient_results = []
        for recipient_key in sorted(k for k in expected_recipients if k[:3] == scope):
            counts = observation_counts.get(recipient_key, Counter())
            delivered_revisions = {key[0] for key in counts}
            is_complete = recipient_key in covered
            accepted_revisions = set()
            repeats = []
            obs_inconsistent = []
            observed_by_revision = defaultdict(set)
            totals_by_revision = Counter()
            for (revision, event_id, digest), count in counts.items():
                observed_by_revision[revision].add((event_id, digest))
                totals_by_revision[revision] += count
            for revision in sorted(delivered_revisions):
                expected_records = revisions.get(revision, set())
                observed = observed_by_revision[revision]
                if len(expected_records) == 1 and observed == expected_records:
                    accepted_revisions.add(revision)
                elif observed:
                    obs_inconsistent.append({"revision": revision,
                                             "records": [list(v) for v in sorted(observed)]})
                total = totals_by_revision[revision]
                if (total > 1 and len(observed) == 1 and len(expected_records) == 1
                        and observed == expected_records):
                    repeats.append({"revision": revision, "deliveries": total,
                                    "replays": total - 1})
            gaps = _missing_ranges(after_revision, through_revision,
                                   accepted_revisions) if is_complete else []
            recipient_results.append({
                "recipient_id": recipient_key[3],
                "coverage": "complete" if is_complete else "incomplete",
                "gaps": gaps,
                "first_gap": gaps[0][0] if gaps else None,
                "repeated_identical_deliveries": repeats,
                "inconsistent_observations": obs_inconsistent,
            })
        results.append({
            "guild_id": guild_id,
            "board_id": board_id,
            "lineage_id": lineage_id,
            "inventory_gaps": inventory_gaps,
            "inconsistent_inventory_records": inconsistent,
            "recipients": recipient_results,
        })

    return {
        "interval": {"after_revision": after_revision,
                     "through_revision": through_revision},
        "scopes": results,
        "foreign_observations_ignored": foreign_observations,
        "work": "O(n log n) in supplied records; no loop over revision values",
    }
