"""Read-only synthetic retention coverage report for GB-T5.S1 section 4.

This module describes which event revisions have declared retention reasons and
which ranges are candidates only when all required evidence is positively
verified. It never changes or deletes event data.
"""

from dataclasses import dataclass
from typing import Iterable, Mapping


REASONS = frozenset({
    "authorized_replay",
    "incomplete_outbox",
    "recovery_pin",
    "backup",
})
REASON_ORDER = ("authorized_replay", "incomplete_outbox", "recovery_pin", "backup")


@dataclass(frozen=True)
class EventRange:
    lineage: str
    start: int
    end: int


@dataclass(frozen=True)
class ProtectionRange:
    lineage: str
    start: int
    end: int
    reason: str


@dataclass(frozen=True)
class CoverageEvidence:
    alternative_checkpoint_verified: bool
    reachable_bytes_complete: bool
    retention_approved: bool

    @property
    def permits_candidates(self) -> bool:
        return (
            self.alternative_checkpoint_verified is True
            and self.reachable_bytes_complete is True
            and self.retention_approved is True
        )


def _valid_range(lineage: object, start: object, end: object) -> bool:
    return (
        isinstance(lineage, str) and bool(lineage)
        and type(start) is int and type(end) is int
        and start >= 0 and end >= start
    )


def _merge_ranges(ranges: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    merged: list[list[int]] = []
    for start, end in sorted(ranges):
        if merged and start <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(start, end) for start, end in merged]


def _append_required(rows: list[dict], start: int, end: int, reasons: list[str]) -> None:
    if rows and rows[-1]["end"] + 1 == start and rows[-1]["reasons"] == reasons:
        rows[-1]["end"] = end
    else:
        rows.append({"start": start, "end": end, "reasons": reasons})


def coverage_report(
    events: Iterable[EventRange],
    protections: Iterable[ProtectionRange],
    evidence_by_lineage: Mapping[str, CoverageEvidence],
) -> dict:
    """Return required and eligible candidate ranges, scoped to each lineage.

    Input positions are inclusive. Uncovered event ranges are candidates only
    when all three positive evidence fields are true for that exact lineage.
    Missing evidence leaves candidates empty. Diagnostics intentionally do not
    include fixture identifiers or values.
    """
    try:
        event_rows = list(events)
        protection_rows = list(protections)
        if not isinstance(evidence_by_lineage, Mapping):
            raise ValueError
        if any(type(item) is not EventRange or not _valid_range(
            item.lineage, item.start, item.end
        ) for item in event_rows):
            raise ValueError
        if any(type(item) is not ProtectionRange or not _valid_range(
            item.lineage, item.start, item.end
        ) or item.reason not in REASONS for item in protection_rows):
            raise ValueError
        if any(
            not isinstance(lineage, str) or type(evidence) is not CoverageEvidence
            or any(type(value) is not bool for value in (
                evidence.alternative_checkpoint_verified,
                evidence.reachable_bytes_complete,
                evidence.retention_approved,
            ))
            for lineage, evidence in evidence_by_lineage.items()
        ):
            raise ValueError
    except (AttributeError, TypeError, ValueError):
        raise ValueError("invalid coverage input") from None

    lineages = sorted({item.lineage for item in event_rows})
    result = []
    for lineage in lineages:
        event_ranges = _merge_ranges(
            (item.start, item.end) for item in event_rows if item.lineage == lineage
        )
        scoped_protection = [
            item for item in protection_rows if item.lineage == lineage
        ]
        required: list[dict] = []
        candidates: list[dict] = []
        permits_candidates = (
            lineage in evidence_by_lineage
            and evidence_by_lineage[lineage].permits_candidates
        )

        for event_start, event_end in event_ranges:
            boundaries = {event_start, event_end + 1}
            for item in scoped_protection:
                start = max(event_start, item.start)
                end = min(event_end, item.end)
                if start <= end:
                    boundaries.add(start)
                    boundaries.add(end + 1)
            ordered = sorted(boundaries)
            for start, next_start in zip(ordered, ordered[1:]):
                end = next_start - 1
                reasons = [
                    reason for reason in REASON_ORDER
                    if any(
                        item.reason == reason and item.start <= start <= item.end
                        for item in scoped_protection
                    )
                ]
                if reasons:
                    _append_required(required, start, end, reasons)
                elif permits_candidates:
                    if candidates and candidates[-1]["end"] + 1 == start:
                        candidates[-1]["end"] = end
                    else:
                        candidates.append({"start": start, "end": end})

        result.append({
            "lineage": lineage,
            "required": required,
            "candidates": candidates,
        })
    return {"lineages": result}
