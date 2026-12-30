"""Classify synthetic commit-ACK trial coverage against the T12 RTT profile.

This module only qualifies the same-region, <=100 ms network precondition.
It does not alter command timings, perform measurements, or compute latency
percentiles. Inputs are synthetic observations supplied by the caller.
"""

from __future__ import annotations

from collections import Counter
from math import isfinite
from typing import Any, Mapping, Sequence


RTT_LIMIT_MS = 100
MAX_ROWS = 1_000_000
OUTCOMES = {"acknowledged", "timeout", "lost", "rejected", "conflict"}


def _integer(value: Any, field: str, *, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ValueError(f"invalid {field}")
    return value


def _text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"invalid {field}")
    return value


def _mapping(value: Any, field: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ValueError(f"invalid {field}")
    return value


def _rows(value: Any, field: str) -> Sequence[Mapping[str, Any]]:
    if not isinstance(value, (list, tuple)) or len(value) > MAX_ROWS:
        raise ValueError(f"invalid {field}")
    rows = tuple(_mapping(row, field) for row in value)
    return rows


def _bounds(value: Mapping[str, Any], field: str) -> tuple[int, int]:
    start = _integer(value.get("start_ns"), f"{field}.start_ns")
    end = _integer(value.get("end_ns"), f"{field}.end_ns")
    if end < start:
        raise ValueError(f"invalid {field}")
    return start, end


def evaluate_trial(
    environment_pair: Mapping[str, Any],
    steady_window: Mapping[str, Any],
    commands: Sequence[Mapping[str, Any]],
    network_observations: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Return per-command RTT eligibility and population-preserving counts.

    All times are integer nanoseconds on the caller's declared common timeline.
    Observation windows are closed intervals. ``clock_uncertainty_ns`` expands
    the possible interval; a submission is covered only when it is inside the
    contracted interval, and uncertainty-only coverage is unresolved.
    RTT bounds are closed and in milliseconds.
    """
    pair = _mapping(environment_pair, "environment_pair")
    pair_id = _text(pair.get("pair_id"), "pair_id")
    client_region = _text(pair.get("client_region"), "client_region")
    server_region = _text(pair.get("server_region"), "server_region")
    if pair.get("independently_declared") is not True:
        raise ValueError("environment_pair must be independently declared")
    same_region = client_region == server_region
    steady_start, steady_end = _bounds(_mapping(steady_window, "steady_window"), "steady_window")

    command_rows = _rows(commands, "commands")
    observation_rows = _rows(network_observations, "network_observations")
    command_ids: set[str] = set()
    offered: list[dict[str, Any]] = []
    for row in command_rows:
        command_id = _text(row.get("command_id"), "command_id")
        if command_id in command_ids:
            raise ValueError("duplicate command_id")
        command_ids.add(command_id)
        submitted_ns = _integer(row.get("submitted_ns"), "submitted_ns")
        outcome = _text(row.get("outcome"), "outcome")
        if outcome not in OUTCOMES:
            raise ValueError("invalid outcome")
        completed_ns = row.get("completed_ns")
        if completed_ns is not None:
            completed_ns = _integer(completed_ns, "completed_ns")
            if completed_ns < submitted_ns:
                raise ValueError("completion precedes submission")
        if steady_start <= submitted_ns <= steady_end:
            offered.append({"command_id": command_id, "submitted_ns": submitted_ns,
                            "outcome": outcome, "completed_ns": completed_ns})

    observations: list[dict[str, Any]] = []
    observation_ids: set[str] = set()
    for row in observation_rows:
        observation_id = _text(row.get("observation_id"), "observation_id")
        if observation_id in observation_ids:
            raise ValueError("duplicate observation_id")
        observation_ids.add(observation_id)
        if row.get("pair_id") != pair_id:
            continue
        start, end = _bounds(row, "observation")
        uncertainty = _integer(row.get("clock_uncertainty_ns", 0), "clock_uncertainty_ns")
        rtt_min = row.get("rtt_min_ms")
        rtt_max = row.get("rtt_max_ms")
        if (isinstance(rtt_min, bool) or not isinstance(rtt_min, (int, float))
                or not isfinite(rtt_min) or rtt_min < 0
                or isinstance(rtt_max, bool) or not isinstance(rtt_max, (int, float))
                or not isfinite(rtt_max) or rtt_max < rtt_min):
            raise ValueError("invalid RTT bounds")
        observations.append({"id": observation_id, "start": start, "end": end,
                             "uncertainty": uncertainty, "min": rtt_min, "max": rtt_max})

    results: list[dict[str, Any]] = []
    for command in offered:
        at = command["submitted_ns"]
        possible = [obs for obs in observations
                    if obs["start"] - obs["uncertainty"] <= at <= obs["end"] + obs["uncertainty"]]
        guaranteed = [obs for obs in possible
                      if obs["start"] + obs["uncertainty"] <= at <= obs["end"] - obs["uncertainty"]]
        classification: str
        reason: str | None = None
        if not same_region:
            classification, reason = "out_of_profile", "region_mismatch"
        elif not possible:
            classification, reason = "unresolved", "no_network_observation"
        elif any(obs not in guaranteed for obs in possible):
            classification, reason = "unresolved", "clock_uncertainty_at_boundary"
        else:
            lo = max(obs["min"] for obs in guaranteed)
            hi = min(obs["max"] for obs in guaranteed)
            if lo > hi:
                classification, reason = "unresolved", "inconsistent_overlapping_observations"
            elif hi <= RTT_LIMIT_MS:
                classification = "qualifying"
            elif lo > RTT_LIMIT_MS:
                classification, reason = "out_of_profile", "rtt_above_limit"
            else:
                classification, reason = "unresolved", "rtt_bound_crosses_limit"
        results.append({"command_id": command["command_id"], "submitted_ns": at,
                        "outcome": command["outcome"], "completed_ns": command["completed_ns"],
                        "classification": classification, "reason": reason})

    classes = Counter(row["classification"] for row in results)
    outcomes = Counter(row["outcome"] for row in offered)
    return {
        "profile": "same-region-rtt<=100ms",
        "environment_pair": {"pair_id": pair_id, "client_region": client_region,
                             "server_region": server_region,
                             "independently_declared": True},
        "steady_window_ns": {"start": steady_start, "end": steady_end,
                             "interval": "closed"},
        "offered_population": len(offered),
        "coverage": {name: classes.get(name, 0)
                     for name in ("qualifying", "out_of_profile", "unresolved")},
        "outcomes": {name: outcomes.get(name, 0)
                     for name in ("acknowledged", "timeout", "lost", "rejected", "conflict")},
        "commands": results,
        "timing_adjustment_applied": False,
        "percentiles_computed": False,
    }
