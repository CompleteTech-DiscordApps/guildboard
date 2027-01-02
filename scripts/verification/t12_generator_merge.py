"""Compare independent generator shards with the registered T12 offer schedule.

The merge keeps one pending offer per generator and one expected offer, so its
working memory is proportional to the number of generator streams.  It checks
schedule coverage only; it makes no claim about fairness, start lag, or traffic.
"""

from __future__ import annotations

import heapq
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

try:
    from .t12_offered_schedule import Offer, offered_schedule
except ImportError:  # direct execution with scripts/verification on sys.path
    from t12_offered_schedule import Offer, offered_schedule


_OFFER_FIELDS = (
    "deadline_ns",
    "guild_index",
    "board_index",
    "editor_index",
    "operation",
    "payload_bytes",
)


def merge_generator_streams(
    profile_id: str,
    streams: Sequence[Iterable[Offer]],
    *,
    matrix_path: Path | None = None,
    example_limit: int = 8,
) -> dict[str, Any]:
    """Check that ordered generator streams cover the registered schedule once.

    Streams must each be strictly increasing by ``Offer.sequence``. An ordering
    violation is reported immediately with ``complete=False`` because continuing
    a lazy merge would make coverage diagnostics unreliable. For ordered input,
    duplicate assignments, missing offers, and content divergence are counted
    independently. Diagnostic samples are capped by both ``example_limit`` and
    the number of streams.
    """
    if not isinstance(streams, Sequence) or isinstance(streams, (str, bytes)):
        raise ValueError("generator streams must be a sequence")
    if type(example_limit) is not int or example_limit < 0:
        raise ValueError("example_limit must be a non-negative integer")

    worker_count = len(streams)
    sample_limit = min(example_limit, worker_count)
    samples: dict[str, list[object]] = {
        "missing_sequences": [],
        "repeated_sequences": [],
        "divergent_records": [],
        "out_of_order_streams": [],
    }
    missing = repeated = divergent = received = unique = out_of_order = 0
    last_assigned: int | None = None
    options = {} if matrix_path is None else {"matrix_path": matrix_path}
    expected = iter(offered_schedule(profile_id, **options))
    try:
        next_expected = next(expected)
    except StopIteration:
        next_expected = None

    iterators = [iter(stream) for stream in streams]
    previous_by_worker: list[int | None] = [None] * worker_count
    heap: list[tuple[int, int, Offer]] = []

    def take(worker: int) -> Offer | None:
        nonlocal out_of_order
        try:
            offer = next(iterators[worker])
        except StopIteration:
            return None
        if not isinstance(offer, Offer) or type(offer.sequence) is not int:
            raise ValueError(f"generator {worker} yielded an invalid offer")
        previous = previous_by_worker[worker]
        if previous is not None and offer.sequence < previous:
            out_of_order += 1
            if len(samples["out_of_order_streams"]) < sample_limit:
                samples["out_of_order_streams"].append({
                    "generator": worker,
                    "previous_sequence": previous,
                    "sequence": offer.sequence,
                })
            return offer
        previous_by_worker[worker] = offer.sequence
        return offer

    for worker in range(worker_count):
        offer = take(worker)
        if offer is not None:
            heapq.heappush(heap, (offer.sequence, worker, offer))

    while heap:
        sequence, worker, offer = heapq.heappop(heap)
        received += 1

        if last_assigned is not None and sequence < last_assigned:
            if len(samples["out_of_order_streams"]) < sample_limit:
                samples["out_of_order_streams"].append({
                    "generator": worker,
                    "previous_sequence": last_assigned,
                    "sequence": sequence,
                })
            return _result(
                profile_id, worker_count, received, unique, missing, repeated,
                divergent, out_of_order, False, samples, sample_limit,
            )

        if (last_assigned is not None and sequence > last_assigned
                and next_expected is not None
                and next_expected.sequence == last_assigned):
            try:
                next_expected = next(expected)
            except StopIteration:
                next_expected = None
        while next_expected is not None and next_expected.sequence < sequence:
            missing += 1
            if len(samples["missing_sequences"]) < sample_limit:
                samples["missing_sequences"].append(next_expected.sequence)
            try:
                next_expected = next(expected)
            except StopIteration:
                next_expected = None

        if sequence == (next_expected.sequence if next_expected is not None else None):
            if sequence == last_assigned:
                repeated += 1
                if len(samples["repeated_sequences"]) < sample_limit:
                    samples["repeated_sequences"].append(sequence)
            else:
                unique += 1
                last_assigned = sequence
            differing = [
                field for field in _OFFER_FIELDS
                if getattr(offer, field) != getattr(next_expected, field)
            ]
            if differing:
                divergent += 1
                if len(samples["divergent_records"]) < sample_limit:
                    samples["divergent_records"].append({
                        "sequence": sequence,
                        "generator": worker,
                        "fields": differing,
                    })
        else:
            divergent += 1
            if sequence != last_assigned:
                unique += 1
                last_assigned = sequence
            if len(samples["divergent_records"]) < sample_limit:
                samples["divergent_records"].append({
                    "sequence": sequence,
                    "generator": worker,
                    "fields": ["sequence"],
                })

        following = take(worker)
        if following is not None:
            if following.sequence < sequence:
                return _result(
                    profile_id, worker_count, received, unique, missing, repeated,
                    divergent, out_of_order, False, samples, sample_limit,
                )
            heapq.heappush(heap, (following.sequence, worker, following))

    if (last_assigned is not None and next_expected is not None
            and next_expected.sequence == last_assigned):
        try:
            next_expected = next(expected)
        except StopIteration:
            next_expected = None
    while next_expected is not None:
        missing += 1
        if len(samples["missing_sequences"]) < sample_limit:
            samples["missing_sequences"].append(next_expected.sequence)
        try:
            next_expected = next(expected)
        except StopIteration:
            next_expected = None

    return _result(
        profile_id, worker_count, received, unique, missing, repeated,
        divergent, out_of_order, True, samples, sample_limit,
    )


def _result(
    profile_id: str,
    worker_count: int,
    received: int,
    unique: int,
    missing: int,
    repeated: int,
    divergent: int,
    out_of_order: int,
    complete: bool,
    samples: dict[str, list[object]],
    sample_limit: int,
) -> dict[str, Any]:
    ordered = complete and missing == 0 and repeated == 0 and divergent == 0
    return {
        "profile": profile_id,
        "generator_count": worker_count,
        "received_count": received,
        "unique_sequence_count": unique,
        "missing_count": missing if complete else None,
        "repeated_count": repeated,
        "divergent_count": divergent,
        "out_of_order_count": out_of_order,
        "complete": complete,
        "exactly_once": ordered,
        "sample_limit": sample_limit,
        "examples": samples,
    }
