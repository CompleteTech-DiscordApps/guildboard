"""Summarize synthetic T12 cold-launch milestones without retaining board data.

Trace rows are attempt-scoped mappings with corpus fields and an ``events``
sequence. Event timestamps are milliseconds in their source clock; subtract
``clock_offset_ms`` to normalize to the common trace clock. Event types are
``user_launch``, ``sdk_ready``, ``authorized``, ``asset_required``,
``asset_ready``, ``board_usable`` and ``cancel``. A usable milestone must set
both ``accepted`` and ``usable`` to true.
"""

from collections.abc import Iterable, Mapping
from math import isfinite
from numbers import Real

from scripts.verification.t12_cold_launch_corpus import summarize as summarize_corpus


def _milliseconds(value: object) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, Real):
        return None
    if not isfinite(value):
        return None
    return value


def summarize(records: Iterable[Mapping[str, object]]) -> dict[str, object]:
    """Return corpus counts, separate attempt outcomes, and aggregate samples.

    Timing samples contain only cache state and elapsed milliseconds. Attempt
    identifiers, event payloads, and serialized board bytes are never returned.
    """
    rows = list(records)
    counts = {
        "total": len(rows),
        "cold_complete": 0,
        "warm_complete": 0,
        "cancelled": 0,
        "missing_observations": 0,
        "out_of_profile": 0,
        "invalid_evidence": 0,
        "usable_before_prerequisite": 0,
    }
    corpus = summarize_corpus(rows)
    samples: list[dict[str, int | float | str]] = []

    for row in rows:
        if not isinstance(row, Mapping):
            counts["invalid_evidence"] += 1
            continue

        one_corpus = summarize_corpus((row,))
        if one_corpus["out_of_profile"]:
            counts["out_of_profile"] += 1
            continue
        if one_corpus["missing_evidence"]:
            counts["invalid_evidence"] += 1
            continue

        cache_state = row["cache_state"]
        events = row.get("events")
        if not isinstance(events, (list, tuple)):
            counts["invalid_evidence"] += 1
            continue

        normalized: list[tuple[str, int | float, Mapping[str, object]]] = []
        bad_event = False
        for event in events:
            if not isinstance(event, Mapping):
                bad_event = True
                break
            kind = event.get("type")
            timestamp = _milliseconds(event.get("timestamp_ms"))
            offset = _milliseconds(event.get("clock_offset_ms", 0))
            if not isinstance(kind, str) or timestamp is None or offset is None:
                bad_event = True
                break
            normalized.append((kind, timestamp - offset, event))
        if bad_event:
            counts["invalid_evidence"] += 1
            continue

        if any(kind == "cancel" for kind, _, _ in normalized):
            counts["cancelled"] += 1
            continue

        starts = [time for kind, time, _ in normalized if kind == "user_launch"]
        auths = [time for kind, time, _ in normalized if kind == "authorized"]
        usable_times = [
            time for kind, time, event in normalized
            if kind == "board_usable" and event.get("accepted") is True and event.get("usable") is True
        ]
        if not starts or not auths or not usable_times:
            counts["missing_observations"] += 1
            continue

        start = min(starts)
        auth = min((time for time in auths if time >= start), default=None)
        usable = min((time for time in usable_times if time >= start), default=None)
        if auth is None or usable is None:
            counts["missing_observations"] += 1
            continue

        required_names = {
            event.get("asset") for kind, _, event in normalized
            if kind == "asset_required" and isinstance(event.get("asset"), str)
        }
        ready_by_name: dict[str, int | float] = {}
        for kind, time, event in normalized:
            asset = event.get("asset")
            if kind == "asset_ready" and isinstance(asset, str):
                ready_by_name[asset] = min(time, ready_by_name.get(asset, time))
        if any(name not in ready_by_name for name in required_names):
            counts["missing_observations"] += 1
            continue

        prerequisites = [auth, *(ready_by_name[name] for name in required_names)]
        last_prerequisite = max(prerequisites)
        if usable < last_prerequisite:
            counts["usable_before_prerequisite"] += 1

        duration = usable - start
        if duration < 0:
            counts["invalid_evidence"] += 1
            continue
        samples.append({"cache_state": cache_state, "elapsed_ms": duration})
        counts["cold_complete" if cache_state == "cold" else "warm_complete"] += 1

    return {"corpus": corpus, "counts": counts, "samples": samples}
