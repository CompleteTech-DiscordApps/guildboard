"""Measure the age of offers still waiting to start at supplied checkpoints.

This is an offline observer for the ``Observation`` records emitted by
``t12_load_statistics``. It accounts for warmup offers and never-started offers,
and does not generate workload or make capacity claims.
"""

from __future__ import annotations

import heapq
from datetime import datetime
from typing import Sequence

from scripts.verification.t12_load_statistics import Observation


MAX_ROWS = 1_000_000


def _timestamp(name: str, value: object) -> None:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{name} must be a timezone-aware datetime")


def summarize_backlog_age(
    observations: Sequence[Observation], checkpoints: Sequence[datetime]
) -> list[dict[str, datetime | int | float | None]]:
    """Return waiting/running counts and oldest waiting age per checkpoint.

    An offer is waiting at time ``t`` when it has been offered by ``t`` and
    has not started by ``t``. Offers and starts at the same instant are both
    applied before measuring that checkpoint, so a zero-delay start is not
    counted as waiting. Results preserve the supplied checkpoint order.
    """
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_ROWS:
        raise ValueError("observations must be a bounded list or tuple")
    if not isinstance(checkpoints, (list, tuple)) or len(checkpoints) > MAX_ROWS:
        raise ValueError("checkpoints must be a bounded list or tuple")

    for index, checkpoint in enumerate(checkpoints):
        _timestamp(f"checkpoint {index}", checkpoint)

    # Events sort by timestamp, then offer, start, completion; applying the
    # whole timestamp group before sampling gives deterministic tie handling.
    events: list[tuple[datetime, int, int]] = []
    offers: list[datetime] = []
    for index, item in enumerate(observations):
        if not isinstance(item, Observation):
            raise ValueError(f"observation {index} must be an Observation")
        _timestamp(f"observation {index} offered_at", item.offered_at)
        if item.started_at is not None:
            _timestamp(f"observation {index} started_at", item.started_at)
            if item.started_at < item.offered_at:
                raise ValueError(f"observation {index} started before it was offered")
        if item.completed_at is not None:
            _timestamp(f"observation {index} completed_at", item.completed_at)
            if item.started_at is None:
                raise ValueError(f"observation {index} completed without starting")
            if item.completed_at < item.started_at:
                raise ValueError(f"observation {index} completed before it started")
        offers.append(item.offered_at)
        events.append((item.offered_at, 0, index))
        if item.started_at is not None:
            events.append((item.started_at, 1, index))
        if item.completed_at is not None:
            events.append((item.completed_at, 2, index))

    ordered_events = sorted(events)
    ordered_checkpoints = sorted(enumerate(checkpoints), key=lambda pair: pair[1])
    waiting = [False] * len(observations)
    running = [False] * len(observations)
    oldest: list[tuple[datetime, int]] = []
    results: list[dict[str, datetime | int | float | None] | None] = [None] * len(checkpoints)
    event_index = 0
    waiting_count = 0
    running_count = 0

    for result_index, checkpoint in ordered_checkpoints:
        while event_index < len(ordered_events) and ordered_events[event_index][0] <= checkpoint:
            _, kind, observation_index = ordered_events[event_index]
            if kind == 0:
                waiting[observation_index] = True
                heapq.heappush(oldest, (offers[observation_index], observation_index))
                waiting_count += 1
            else:
                if kind == 1 and waiting[observation_index]:
                    waiting[observation_index] = False
                    waiting_count -= 1
                    running[observation_index] = True
                    running_count += 1
                elif kind == 2 and running[observation_index]:
                    running[observation_index] = False
                    running_count -= 1
            event_index += 1

        while oldest and not waiting[oldest[0][1]]:
            heapq.heappop(oldest)
        age = (checkpoint - oldest[0][0]).total_seconds() if oldest else None
        results[result_index] = {
            "checkpoint_at": checkpoint,
            "waiting_count": waiting_count,
            "running_count": running_count,
            "oldest_wait_seconds": age,
        }

    return [result for result in results if result is not None]
