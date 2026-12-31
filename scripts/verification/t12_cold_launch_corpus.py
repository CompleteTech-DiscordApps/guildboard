"""Classify synthetic cold-launch corpus rows against the T12 research profile."""

from collections.abc import Iterable, Mapping


MAX_SERIALIZED_BYTES = 2 * 1024 * 1024
MAX_OBJECTS = 1000


def summarize(records: Iterable[Mapping[str, object]]) -> dict[str, int]:
    """Return aggregate eligibility counts without retaining supplied board data.

    Each record supplies ``cache_state`` (``cold`` or ``warm``), the original
    serialized ``board_bytes``, and an independently measured ``object_count``.
    Missing or malformed evidence is counted separately from profile violations.
    """
    counts = {
        "total": 0,
        "cold_eligible": 0,
        "warm": 0,
        "missing_evidence": 0,
        "out_of_profile": 0,
    }
    for record in records:
        counts["total"] += 1
        if not isinstance(record, Mapping):
            counts["missing_evidence"] += 1
            continue

        cache_state = record.get("cache_state")
        board_bytes = record.get("board_bytes")
        object_count = record.get("object_count")
        if (
            cache_state not in ("cold", "warm")
            or not isinstance(board_bytes, bytes)
            or type(object_count) is not int
            or object_count < 0
        ):
            counts["missing_evidence"] += 1
            continue

        if len(board_bytes) > MAX_SERIALIZED_BYTES or object_count > MAX_OBJECTS:
            counts["out_of_profile"] += 1
        elif cache_state == "warm":
            counts["warm"] += 1
        else:
            counts["cold_eligible"] += 1

    return counts
