"""Account for synthetic load events across warmup, steady and drain phases.

This observer consumes the same bounded observations as ``t12_load_statistics``.
It does not generate load, alter percentile calculations, or infer capacity from
an incomplete run.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime
from typing import Sequence

from scripts.verification.t12_load_statistics import Observation, summarize_run


PHASES = ("warmup", "steady", "drain")
MAX_ROWS = 1_000_000


def _timestamp(name: str, value: object) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def _phase(when: datetime, *, warmup_ended_at: datetime, steady_ended_at: datetime) -> str:
    if when < warmup_ended_at:
        return "warmup"
    if when < steady_ended_at:
        return "steady"
    return "drain"


def summarize_phase_spill(
    observations: Sequence[Observation],
    *,
    run_started_at: datetime,
    warmup_ended_at: datetime,
    steady_ended_at: datetime,
    observation_cutoff_at: datetime,
) -> dict[str, object]:
    """Count offers, starts and completions in each phase and reconcile totals.

    Phase intervals are ``[run start, warmup end)``, ``[warmup end, steady
    end)``, and ``[steady end, observation cutoff]``. An offer with no start is
    waiting at cutoff; a started attempt with no completion is outstanding.
    Completed terminal failures remain separately counted by outcome.
    """
    bounds = (
        ("run_started_at", run_started_at),
        ("warmup_ended_at", warmup_ended_at),
        ("steady_ended_at", steady_ended_at),
        ("observation_cutoff_at", observation_cutoff_at),
    )
    for name, value in bounds:
        _timestamp(name, value)
    if not run_started_at <= warmup_ended_at <= steady_ended_at <= observation_cutoff_at:
        raise ValueError("phase boundaries must satisfy start <= warmup end <= steady end <= cutoff")
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")

    phases = {phase: {"offers": 0, "starts": 0, "completions": 0} for phase in PHASES}
    offer_to_start = Counter()
    start_to_completion = Counter()
    waiting = 0
    outstanding = 0
    terminal_failures: Counter[str] = Counter()
    measured_totals = {"offered": 0, "started": 0, "completed": 0}

    for index, item in enumerate(observations):
        if not isinstance(item, Observation):
            raise ValueError(f"observation {index} must be an Observation")
        for label, stamp in (("offered_at", item.offered_at), ("started_at", item.started_at),
                             ("completed_at", item.completed_at)):
            if stamp is not None:
                _timestamp(f"observation {index} {label}", stamp)
        if not run_started_at <= item.offered_at <= observation_cutoff_at:
            raise ValueError(f"observation {index} offered_at is outside the run")
        if item.started_at is not None and not item.offered_at <= item.started_at <= observation_cutoff_at:
            raise ValueError(f"observation {index} started_at is out of order")
        if item.completed_at is not None:
            if item.started_at is None:
                raise ValueError(f"observation {index} completed without starting")
            if not item.started_at <= item.completed_at <= observation_cutoff_at:
                raise ValueError(f"observation {index} completed_at is out of order")

        offered_phase = _phase(item.offered_at, warmup_ended_at=warmup_ended_at,
                               steady_ended_at=steady_ended_at)
        phases[offered_phase]["offers"] += 1
        measured_offer = item.offered_at >= warmup_ended_at
        if measured_offer:
            measured_totals["offered"] += 1
            measured_totals["started"] += item.started_at is not None
            measured_totals["completed"] += item.completed_at is not None
        started_phase = None
        if item.started_at is None:
            waiting += 1
        else:
            started_phase = _phase(item.started_at, warmup_ended_at=warmup_ended_at,
                                   steady_ended_at=steady_ended_at)
            phases[started_phase]["starts"] += 1
            offer_to_start[(offered_phase, started_phase)] += 1
            if item.completed_at is None:
                outstanding += 1
            else:
                completed_phase = _phase(item.completed_at, warmup_ended_at=warmup_ended_at,
                                         steady_ended_at=steady_ended_at)
                phases[completed_phase]["completions"] += 1
                start_to_completion[(started_phase, completed_phase)] += 1
                if item.outcome not in (None, "success"):
                    terminal_failures[item.outcome] += 1

    statistics = summarize_run(
        observations,
        run_started_at=run_started_at,
        warmup_ended_at=warmup_ended_at,
        run_ended_at=observation_cutoff_at,
    )
    expected = {key: statistics[key] for key in measured_totals}
    if measured_totals != expected:
        raise ValueError("phase counts do not reconcile with t12_load_statistics")

    return {
        "phases": phases,
        "transitions": {
            "offer_to_start": {f"{left}->{right}": offer_to_start[(left, right)]
                               for left in PHASES for right in PHASES},
            "start_to_completion": {f"{left}->{right}": start_to_completion[(left, right)]
                                     for left in PHASES for right in PHASES},
        },
        "waiting_to_start_at_cutoff": waiting,
        "started_without_completion_at_cutoff": outstanding,
        "terminal_failures": dict(sorted(terminal_failures.items())),
        "measured_totals": measured_totals,
        "t12_load_statistics_totals": expected,
    }
