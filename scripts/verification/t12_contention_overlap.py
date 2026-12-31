"""Measure distinct writers overlapping on scoped synthetic editor targets.

This summarizes supplied intervals only. It does not generate load, infer
conflict outcomes, or apply a release threshold. Intervals are half-open
``[start_ns, end_ns)``; attempts without an end are reported separately and
excluded from measured overlap.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any


MAX_ATTEMPTS = 1_000_000


def _identity(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"invalid {field}")
    return value


def _timestamp(value: Any, field: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(f"invalid {field}")
    return value


def _attempts(value: Any) -> Sequence[Mapping[str, Any]]:
    if not isinstance(value, (list, tuple)) or len(value) > MAX_ATTEMPTS:
        raise ValueError("invalid attempts")
    if any(not isinstance(row, Mapping) for row in value):
        raise ValueError("invalid attempt row")
    return value


def summarize_contention(attempts: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Return scope-separated writer and competing-time counts.

    Each row supplies ``board_id``, ``attempt_id``, ``editor_id``,
    ``start_ns``, nullable ``end_ns``, and a sequence of ``target_ids``.
    Attempt identity is unique within a board, while reuse on another board is
    valid. A compound row contributes one interval per unique target. At each
    board/target, overlapping attempts from one editor count as one writer.
    ``writer_ns`` integrates distinct writers over time; ``competing_ns`` is
    elapsed time with at least two distinct writers in flight.
    """
    rows = _attempts(attempts)
    identities: set[tuple[str, str]] = set()
    events: dict[tuple[str, str], list[tuple[int, str, int]]] = defaultdict(list)
    incomplete = 0
    measured = 0

    for row in rows:
        board_id = _identity(row.get("board_id"), "board_id")
        attempt_id = _identity(row.get("attempt_id"), "attempt_id")
        editor_id = _identity(row.get("editor_id"), "editor_id")
        identity = (board_id, attempt_id)
        if identity in identities:
            raise ValueError("duplicate attempt identity")
        identities.add(identity)

        start = _timestamp(row.get("start_ns"), "start_ns")
        end_value = row.get("end_ns")
        end = None if end_value is None else _timestamp(end_value, "end_ns")
        if end is not None and end < start:
            raise ValueError("end precedes start")
        target_ids = row.get("target_ids")
        if (not isinstance(target_ids, (list, tuple)) or not target_ids
                or any(not isinstance(target, str) or not target.strip()
                       for target in target_ids)):
            raise ValueError("invalid target_ids")

        if end is None:
            incomplete += 1
            continue
        measured += 1
        for target_id in set(target_ids):
            key = (board_id, target_id)
            events[key].append((start, editor_id, 1))
            events[key].append((end, editor_id, -1))

    target_rows: list[dict[str, Any]] = []
    for (board_id, target_id), target_events in sorted(events.items()):
        target_events.sort(key=lambda event: event[0])
        active_by_writer: dict[str, int] = {}
        active_writers = 0
        peak_writers = 0
        writer_ns = 0
        competing_ns = 0
        previous = target_events[0][0]
        index = 0
        while index < len(target_events):
            timestamp = target_events[index][0]
            elapsed = timestamp - previous
            writer_ns += active_writers * elapsed
            if active_writers >= 2:
                competing_ns += elapsed

            deltas: dict[str, int] = defaultdict(int)
            while index < len(target_events) and target_events[index][0] == timestamp:
                _, writer, delta = target_events[index]
                deltas[writer] += delta
                index += 1
            for writer, delta in deltas.items():
                before = active_by_writer.get(writer, 0)
                after = before + delta
                if after < 0:
                    raise ValueError("invalid interval events")
                if before == 0 < after:
                    active_writers += 1
                elif before > 0 == after:
                    active_writers -= 1
                if after:
                    active_by_writer[writer] = after
                else:
                    active_by_writer.pop(writer, None)
            peak_writers = max(peak_writers, active_writers)
            previous = timestamp

        if peak_writers:
            target_rows.append({
                "board_id": board_id,
                "target_id": target_id,
                "peak_writers": peak_writers,
                "writer_ns": writer_ns,
                "competing_ns": competing_ns,
            })

    return {
        "attempt_count": len(rows),
        "measured_attempt_count": measured,
        "incomplete_attempt_count": incomplete,
        "target_count": len(target_rows),
        "competing_target_count": sum(row["competing_ns"] > 0 for row in target_rows),
        "targets": target_rows,
    }
