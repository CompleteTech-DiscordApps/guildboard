"""Reconcile a bounded offered schedule with synthetic attempt observations.

This diagnostic checks schedule coverage and first-attempt metadata only. It
does not interpret retries, generate load, or apply a capacity budget.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import Any

from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_offered_schedule import Offer


MAX_ROWS = 1_000_000
MAX_SAMPLE = 32
_IDENTITY = ("guild_index", "board_index", "editor_index", "sequence")
_METADATA = ("deadline_ns", "operation", "payload_bytes")


def _valid_offer(offer: Offer, index: int) -> None:
    if not isinstance(offer, Offer):
        raise ValueError(f"offer {index} must be an Offer")
    for name in (*_IDENTITY, *_METADATA):
        value = getattr(offer, name)
        if name == "operation":
            valid = type(value) is str and bool(value)
        else:
            valid = type(value) is int and value >= 0
        if not valid:
            raise ValueError(f"offer {index} has invalid {name}")


def _timestamp(value: object, label: str, index: int) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"attempt {index} {label} must be timezone-aware")


def _identity(offer: Offer) -> tuple[int, int, int, int]:
    return tuple(getattr(offer, field) for field in _IDENTITY)  # type: ignore[return-value]


def summarize_offer_coverage(
    schedule: Sequence[Offer],
    attempts: Sequence[tuple[Offer, Observation]],
    *,
    sample_limit: int = 8,
) -> dict[str, Any]:
    """Reconcile expected offers with observation records and first attempts.

    Identity includes guild, board, editor and sequence. Deadline, operation
    and payload size are compared as metadata. ``missing_observations`` counts
    expected identities with no observation row; ``never_started`` counts
    matched rows whose explicit Observation has no start timestamp. Samples
    contain input positions and anomaly labels only, never payload values.

    The returned counts are independent of input ordering. ``reordered`` counts
    matched first attempts whose schedule positions regress in attempt order.
    Both inputs must be materialized bounded lists or tuples.
    """
    if type(schedule) not in (list, tuple) or len(schedule) > MAX_ROWS:
        raise ValueError("schedule must be a bounded list or tuple")
    if type(attempts) not in (list, tuple) or len(attempts) > MAX_ROWS:
        raise ValueError("attempts must be a bounded list or tuple")
    if type(sample_limit) is not int or not 0 <= sample_limit <= MAX_SAMPLE:
        raise ValueError("sample_limit must be between 0 and MAX_SAMPLE")

    expected: dict[tuple[int, int, int, int], tuple[int, Offer]] = {}
    for index, offer in enumerate(schedule):
        _valid_offer(offer, index)
        key = _identity(offer)
        if key in expected:
            raise ValueError(f"schedule position {index} duplicates a scoped offer")
        expected[key] = (index, offer)

    rows: dict[tuple[int, int, int, int], list[tuple[int, Offer, Observation]]] = {}
    for index, row in enumerate(attempts):
        if type(row) is not tuple or len(row) != 2:
            raise ValueError(f"attempt {index} must pair an Offer and Observation")
        offer, observation = row
        _valid_offer(offer, index)
        if not isinstance(observation, Observation):
            raise ValueError(f"attempt {index} must contain an Observation")
        _timestamp(observation.offered_at, "offered_at", index)
        for field in ("started_at", "completed_at"):
            stamp = getattr(observation, field)
            if stamp is not None:
                _timestamp(stamp, field, index)
        if observation.started_at is not None and observation.started_at < observation.offered_at:
            raise ValueError(f"attempt {index} starts before it was offered")
        if observation.completed_at is not None and (
            observation.started_at is None or observation.completed_at < observation.started_at
        ):
            raise ValueError(f"attempt {index} completion requires a preceding start")
        rows.setdefault(_identity(offer), []).append((index, offer, observation))

    missing = [key for key in expected if key not in rows]
    unexpected = [key for key in rows if key not in expected]
    duplicate_attempts = sum(max(0, len(items) - 1) for key, items in rows.items() if key in expected)
    metadata_conflicts = 0
    conflict_fields = {name: 0 for name in _METADATA}
    reordered = 0
    samples: list[dict[str, int | str]] = []

    def add(label: str, schedule_position: int | None, attempt_position: int | None) -> None:
        if len(samples) < sample_limit:
            sample: dict[str, int | str] = {"kind": label}
            if schedule_position is not None:
                sample["schedule_position"] = schedule_position
            if attempt_position is not None:
                sample["attempt_position"] = attempt_position
            samples.append(sample)

    for key in missing:
        add("missing_observation", expected[key][0], None)
    for key in unexpected:
        for attempt_position, _, _ in rows[key]:
            add("unexpected_attempt", None, attempt_position)

    matched_in_attempt_order: list[tuple[int, int]] = []
    for key, items in rows.items():
        if key not in expected:
            continue
        schedule_position, scheduled = expected[key]
        if len(items) > 1:
            for attempt_position, _, _ in items[1:]:
                add("duplicate_first_attempt", schedule_position, attempt_position)
        first_position = items[0][0]
        differing_by_identity = {
            name for _, attempted, _ in items
            for name in _METADATA
            if getattr(scheduled, name) != getattr(attempted, name)
        }
        if differing_by_identity:
            metadata_conflicts += 1
            for name in differing_by_identity:
                conflict_fields[name] += 1
            add("conflicting_metadata", schedule_position, first_position)
            for attempt_position, attempted, _ in items[1:]:
                if any(getattr(scheduled, name) != getattr(attempted, name) for name in _METADATA):
                    add("conflicting_metadata", schedule_position, attempt_position)
        matched_in_attempt_order.append((first_position, schedule_position))

    matched_in_attempt_order.sort()
    previous = -1
    for attempt_position, schedule_position in matched_in_attempt_order:
        if schedule_position < previous:
            reordered += 1
            add("reordered_observation", schedule_position, attempt_position)
        previous = max(previous, schedule_position)

    never_started = sum(
        1 for key, items in rows.items()
        if key in expected and items[0][2].started_at is None
    )
    return {
        "evidence": "fixture",
        "schedule_count": len(schedule),
        "attempt_record_count": len(attempts),
        "matched_first_attempts": sum(1 for key in rows if key in expected),
        "missing_observations": len(missing),
        "unexpected_attempt_records": sum(len(rows[key]) for key in unexpected),
        "duplicate_first_attempts": duplicate_attempts,
        "conflicting_metadata": metadata_conflicts,
        "metadata_conflict_fields": conflict_fields,
        "never_started": never_started,
        "reordered": reordered,
        "samples": samples,
    }
