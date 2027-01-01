"""Compare synthetic launch observations for GB-T11.02.02.T1 and T12.

This fixture describes differences only. It neither measures a client nor
determines why two launches differ. No supplied identifiers leave the fixture.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from hashlib import sha256
from typing import Any

from scripts.verification import t12_cold_launch_corpus


MAX_SAMPLES = 256
_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}")
_DIMENSIONS = (
    "trial_id", "board_id", "content_cut", "client_profile", "client_version",
    "app_build", "sdk_version", "environment", "cache_procedure",
)
_MILESTONES = ("launch_ms", "ready_ms", "authenticated_ms", "accepted_ms", "usable_ms")
_CACHE_EVIDENCE = {"cold": "empty", "warm": "primed"}
_FIELDS = _DIMENSIONS + _MILESTONES + (
    "cache_state", "cache_evidence", "board_bytes", "object_count", "evidence_class", "outcome",
)
_Key = tuple[tuple[str, ...], int, bytes]


def _key(row: Mapping[str, Any]) -> _Key | None:
    """Bind the declared cut to the actual in-profile serialized content."""
    labels = tuple(row.get(name) for name in _DIMENSIONS)
    if not all(type(value) is str and _TOKEN.fullmatch(value) for value in labels):
        return None
    board = row["board_bytes"]
    if type(board) is not bytes or not board:
        return None
    return labels, row["object_count"], sha256(board).digest()


def _duration(row: Mapping[str, Any], side: str) -> int | None:
    if (
        row.get("outcome") != "usable"
        or row.get("evidence_class") != "fixture"
        or row.get("cache_evidence") != _CACHE_EVIDENCE[side]
    ):
        return None
    times = [row.get(field) for field in _MILESTONES]
    if not all(type(t) is int and 0 <= t < 2**53 for t in times):
        return None
    if times != sorted(times):
        return None
    return times[-1] - times[0]


def summarize(records: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """Return disjoint per-side launch counts and signed warm minus cold samples.

    Supply at most MAX_SAMPLES observations, including failures. Each side
    supplies the corpus fields cache_state, board_bytes and object_count.
    Use evidence_class "fixture" and report the observed cache condition in
    cache_evidence ("empty" for cold, "primed" for warm).

    The labels in _DIMENSIONS are synthetic tokens of up to 96 characters.
    content_cut identifies lineage, revision and required assets. client_profile
    pins device, OS and channel. environment pins network, route and mapping.
    Use the same cache_procedure for both conditions in a trial.

    A "usable" outcome requires all five _MILESTONES in order on that launch's
    own monotonic clock, in integer milliseconds from 0 through 2**53 - 1.
    Equal ticks are allowed at the clock's resolution. Usable includes
    required assets for the authenticated, accepted board. "cancelled" and
    "startup_failed" remain visible even without milestones. Other missing
    evidence is incomplete. A complete launch with no usable partner is
    unmatched. Repeated sides make the group's usable launches ambiguous.
    Pairs follow sorted internal keys and contain only elapsed times and deltas.
    """
    categories = (
        "paired", "unmatched", "ambiguous", "cancelled", "startup_failed",
        "incomplete", "out_of_profile",
    )
    counts = {side: dict.fromkeys(categories, 0) for side in ("cold", "warm", "unknown")}
    groups: dict[_Key, dict[str, list[int | None]]] = defaultdict(
        lambda: {"cold": [], "warm": []}
    )
    total = 0
    for total, record in enumerate(records, 1):
        if total > MAX_SAMPLES:
            raise ValueError("too many launch observations")
        if not isinstance(record, Mapping):
            counts["unknown"]["incomplete"] += 1
            continue
        # Read each field once so corpus checks and pairing see the same values.
        row = {name: record.get(name) for name in _FIELDS}
        side = row["cache_state"]
        if type(side) is not str or side not in _CACHE_EVIDENCE:
            side = row["cache_state"] = "unknown"
        corpus = t12_cold_launch_corpus.summarize((row,))
        eligible = (side == "cold" and corpus["cold_eligible"]) or (side == "warm" and corpus["warm"])
        key = _key(row) if eligible else None
        if key is not None:
            # Count partners before filtering unsuccessful launches.
            duration = _duration(row, side)
            groups[key][side].append(duration)
            if duration is not None:
                continue

        outcome = row["outcome"]
        if type(outcome) is str and outcome in ("cancelled", "startup_failed"):
            counts[side][outcome] += 1
        elif corpus["out_of_profile"]:
            counts[side]["out_of_profile"] += 1
        else:
            counts[side]["incomplete"] += 1

    pairs = []
    duplicate_groups = 0
    for key in sorted(groups):
        group = groups[key]
        cold, warm = group["cold"], group["warm"]
        if len(cold) == len(warm) == 1 and cold[0] is not None and warm[0] is not None:
            pairs.append({
                "cold_ms": cold[0],
                "warm_ms": warm[0],
                "warm_minus_cold_ms": warm[0] - cold[0],
            })
            counts["cold"]["paired"] += 1
            counts["warm"]["paired"] += 1
            continue

        duplicate = len(cold) > 1 or len(warm) > 1
        duplicate_groups += int(duplicate)
        category = "ambiguous" if duplicate else "unmatched"
        for side, durations in group.items():
            counts[side][category] += sum(ms is not None for ms in durations)

    return {
        "total": total,
        "launches": counts,
        "duplicate_groups": duplicate_groups,
        "pairs": pairs,
    }
