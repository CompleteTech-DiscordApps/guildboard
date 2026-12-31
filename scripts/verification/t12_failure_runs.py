"""Summarize streaks in bounded synthetic per-editor load observations.

The caller supplies scheduled offers and explicit terminal observations. This
module joins only by ``(editor_id, sequence)`` and measures runs in offered
order; completion timestamps never reorder the offer stream. It does not infer
outages or apply alert thresholds.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime


OUTCOMES = frozenset({"success", "timeout", "loss", "conflict", "rejection", "throttle"})
FAILURES = OUTCOMES - {"success"}


@dataclass(frozen=True)
class Offer:
    """One offer identified within its editor's monotonically scoped sequence."""

    editor_id: str
    sequence: int


@dataclass(frozen=True)
class TerminalObservation:
    """An explicit terminal observation; ``outcome=None`` is unresolved."""

    editor_id: str
    sequence: int
    observed_at: datetime
    outcome: str | None


def _validate_timestamp(name: str, value: datetime) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def _run_summary(values: list[bool]) -> dict[str, object]:
    runs: list[int] = []
    current = 0
    for matches in values:
        if matches:
            current += 1
        elif current:
            runs.append(current)
            current = 0
    if current:
        runs.append(current)
    return {"runs": runs, "run_count": len(runs), "longest": max(runs, default=0)}


def summarize_failure_runs(
    offers: Sequence[Offer], observations: Sequence[TerminalObservation]
) -> dict[str, object]:
    """Join a bounded offered window to terminal observations and measure runs.

    Sequence numbers are unique within each editor and define offer order. A
    missing observation and an explicit unresolved observation both break all
    runs, while their counts are reported separately. Equal observation times
    are valid and do not affect offered ordering.
    """
    if not isinstance(offers, Sequence) or isinstance(offers, (str, bytes)):
        raise ValueError("offers must be a sequence")
    if not isinstance(observations, Sequence) or isinstance(observations, (str, bytes)):
        raise ValueError("observations must be a sequence")

    offers_by_editor: dict[str, list[Offer]] = {}
    offer_keys: set[tuple[str, int]] = set()
    for index, offer in enumerate(offers):
        if not isinstance(offer, Offer):
            raise ValueError(f"offer {index} must be an Offer")
        if not isinstance(offer.editor_id, str) or not offer.editor_id:
            raise ValueError(f"offer {index} has an invalid editor_id")
        if type(offer.sequence) is not int or offer.sequence < 0:
            raise ValueError(f"offer {index} has an invalid sequence")
        key = (offer.editor_id, offer.sequence)
        if key in offer_keys:
            raise ValueError("duplicate offered editor sequence")
        offer_keys.add(key)
        offers_by_editor.setdefault(offer.editor_id, []).append(offer)

    observations_by_key: dict[tuple[str, int], TerminalObservation] = {}
    for index, observation in enumerate(observations):
        if not isinstance(observation, TerminalObservation):
            raise ValueError(f"observation {index} must be a TerminalObservation")
        if not isinstance(observation.editor_id, str) or not observation.editor_id:
            raise ValueError(f"observation {index} has an invalid editor_id")
        if type(observation.sequence) is not int or observation.sequence < 0:
            raise ValueError(f"observation {index} has an invalid sequence")
        _validate_timestamp(f"observation {index} observed_at", observation.observed_at)
        if observation.outcome is not None and (
            not isinstance(observation.outcome, str) or observation.outcome not in OUTCOMES
        ):
            raise ValueError(f"observation {index} has an unknown outcome")
        key = (observation.editor_id, observation.sequence)
        if key not in offer_keys:
            raise ValueError(f"observation {index} refers to an unknown offer")
        if key in observations_by_key:
            raise ValueError("duplicate terminal observation for offered sequence")
        observations_by_key[key] = observation

    editors: dict[str, dict[str, object]] = {}
    for editor_id in sorted(offers_by_editor):
        editor_offers = sorted(offers_by_editor[editor_id], key=lambda item: item.sequence)
        outcomes = {outcome: 0 for outcome in sorted(OUTCOMES)}
        known_failure_flags: list[bool] = []
        flags_by_outcome = {outcome: [] for outcome in sorted(OUTCOMES)}
        missing = unresolved = 0
        for offer in editor_offers:
            observation = observations_by_key.get((editor_id, offer.sequence))
            if observation is None:
                missing += 1
                known_failure_flags.append(False)
                for values in flags_by_outcome.values():
                    values.append(False)
            elif observation.outcome is None:
                unresolved += 1
                known_failure_flags.append(False)
                for values in flags_by_outcome.values():
                    values.append(False)
            else:
                outcomes[observation.outcome] += 1
                known_failure_flags.append(observation.outcome in FAILURES)
                for outcome, values in flags_by_outcome.items():
                    values.append(observation.outcome == outcome)
        run_summaries = {outcome: _run_summary(values) for outcome, values in flags_by_outcome.items()}
        run_summaries["failures"] = _run_summary(known_failure_flags)
        editors[editor_id] = {
            "offered": len(editor_offers),
            "observed": sum(outcomes.values()),
            "outcomes": outcomes,
            "gaps": {"missing": missing, "unresolved": unresolved},
            "runs": run_summaries,
        }

    totals = {outcome: sum(editor["outcomes"][outcome] for editor in editors.values()) for outcome in sorted(OUTCOMES)}
    return {
        "offered": len(offers),
        "observed": sum(totals.values()),
        "outcomes": totals,
        "gaps": {
            "missing": sum(editor["gaps"]["missing"] for editor in editors.values()),
            "unresolved": sum(editor["gaps"]["unresolved"] for editor in editors.values()),
        },
        "editors": editors,
    }
