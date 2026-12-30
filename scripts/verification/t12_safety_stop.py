"""Offline rehearsal of the six GB-T12.S1 workload safety stops.

This module consumes synthetic observations only. It never starts a workload
or retains a caller's observation objects in its result.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Iterable, Mapping


MEMORY_CUTOFF_PERCENT = Decimal("10")
DISK_CUTOFF_PERCENT = Decimal("15")


@dataclass(frozen=True)
class TrialInputs:
    """Explicit trial limits; no approval values are supplied by this module."""

    sustained_lag_seconds: Decimal
    lag_stop_seconds: Decimal
    host_safety_budget_exceeded: bool | None


@dataclass(frozen=True)
class Assessment:
    status: str
    observation_index: int | None
    reasons: tuple[str, ...]
    consumed_observations: int
    workload_started: bool = False


def _decimal(value: object) -> Decimal | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        converted = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return None
    return converted if converted.is_finite() else None


def assess(observations: Iterable[Mapping[str, object]], trial: TrialInputs) -> Assessment:
    """Return the earliest halt, collecting every reason at that observation.

    Each observation contains ``memory_percent``, ``free_disk_percent``,
    ``unauthorized_effect``, ``acknowledged_mutation_missing``,
    ``shared_workload_interference``, ``destructive_authority_present`` and
    ``lag_recovered``. Missing or invalid safety evidence blocks the
    assessment. Memory and disk stops are strictly below their cutoffs.

    Lag duration and host budget are mandatory trial inputs. A lag stop is
    strictly greater than the caller supplied limit and applies only while the
    observation says recovery has not occurred. Observation-level host budget
    evidence, when present, overrides the trial value for that point.
    """
    if not isinstance(trial, TrialInputs):
        return Assessment("blocked", None, ("unknown_safety_evidence",), 0)

    lag = _decimal(trial.sustained_lag_seconds)
    lag_limit = _decimal(trial.lag_stop_seconds)
    if lag is None or lag_limit is None or lag < 0 or lag_limit < 0:
        return Assessment("blocked", None, ("unknown_safety_evidence",), 0)
    if trial.host_safety_budget_exceeded is None or type(trial.host_safety_budget_exceeded) is not bool:
        return Assessment("blocked", None, ("unknown_safety_evidence",), 0)

    required_flags = (
        "unauthorized_effect", "acknowledged_mutation_missing",
        "shared_workload_interference", "destructive_authority_present", "lag_recovered",
    )
    consumed = 0
    for index, observation in enumerate(observations):
        consumed += 1
        if not isinstance(observation, Mapping):
            return Assessment("blocked", index, ("unknown_safety_evidence",), consumed)

        memory = _decimal(observation.get("memory_percent"))
        disk = _decimal(observation.get("free_disk_percent"))
        flags = {key: observation.get(key) for key in required_flags}
        budget = observation.get("host_safety_budget_exceeded", trial.host_safety_budget_exceeded)
        if (memory is None or disk is None
                or any(type(value) is not bool for value in flags.values())
                or type(budget) is not bool):
            return Assessment("blocked", index, ("unknown_safety_evidence",), consumed)

        reasons: list[str] = []
        if flags["unauthorized_effect"]:
            reasons.append("unauthorized_effect")
        if flags["acknowledged_mutation_missing"]:
            reasons.append("acknowledged_mutation_missing")
        if memory < MEMORY_CUTOFF_PERCENT:
            reasons.append("available_memory_below_cutoff")
        if disk < DISK_CUTOFF_PERCENT:
            reasons.append("free_disk_below_cutoff")
        if lag > lag_limit and not flags["lag_recovered"]:
            reasons.append("sustained_generator_lag")
        if budget:
            reasons.append("host_safety_budget_exceeded")
        if flags["shared_workload_interference"]:
            reasons.append("shared_workload_interference")
        if not flags["destructive_authority_present"]:
            reasons.append("destructive_authority_missing")
        if reasons:
            return Assessment("halted", index, tuple(reasons), consumed)

    if consumed == 0:
        return Assessment("blocked", None, ("unknown_safety_evidence",), 0)
    return Assessment("clear", None, (), consumed)
