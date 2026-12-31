"""Compare bounded synthetic snapshot-plus-tail recovery alternatives.

The frontier is descriptive: it identifies feasible nondominated choices by
transfer bytes and replay events without selecting a production strategy.
"""

from dataclasses import dataclass
from typing import Iterable

from scripts.verification.t5_tail_budget import Candidate, Event, evaluate_candidates


@dataclass(frozen=True)
class FrontierResult:
    candidate: Candidate
    feasible: bool
    reason: str | None
    snapshot_bytes: int | None
    tail_bytes: int | None
    total_bytes: int | None
    tail_events: int
    on_frontier: bool


def _valid_bound(value: object) -> bool:
    return type(value) is int and value >= 0


def evaluate_frontier(
    candidates: Iterable[Candidate],
    events: Iterable[Event],
    *,
    max_tail_events: int | None,
    max_tail_bytes: int | None,
    max_snapshot_bytes: int | None,
    max_total_bytes: int | None,
) -> list[FrontierResult]:
    """Evaluate candidates and mark all feasible Pareto choices.

    Every byte bound is required. Missing snapshot observations stay distinct
    from a measured zero-byte snapshot. Input order is preserved in results.
    """
    candidate_list = list(candidates)
    if not _valid_bound(max_snapshot_bytes):
        return [FrontierResult(c, False, "snapshot_bound_unavailable", c.snapshot.transfer_bytes,
                               None, None, 0, False) for c in candidate_list]
    if not _valid_bound(max_total_bytes):
        return [FrontierResult(c, False, "total_bound_unavailable", c.snapshot.transfer_bytes,
                               None, None, 0, False) for c in candidate_list]

    tail_results = evaluate_candidates(
        candidate_list, events, max_tail_events=max_tail_events,
        max_tail_bytes=max_tail_bytes,
    )
    results: list[FrontierResult] = []
    for checked in tail_results:
        snapshot_bytes = checked.snapshot_bytes
        reason = checked.reason
        total_bytes = None
        if reason is None:
            if type(snapshot_bytes) is not int or snapshot_bytes < 0:
                reason = "snapshot_size_unavailable"
            elif snapshot_bytes > max_snapshot_bytes:
                reason = "snapshot_byte_limit"
            elif checked.tail_bytes is None:
                reason = "tail_size_unavailable"
            else:
                total_bytes = snapshot_bytes + checked.tail_bytes
                if total_bytes > max_total_bytes:
                    reason = "total_byte_limit"
        results.append(FrontierResult(
            checked.candidate, reason is None, reason, snapshot_bytes,
            checked.tail_bytes, total_bytes, checked.tail_events, False,
        ))

    feasible_indexes = [i for i, result in enumerate(results) if result.feasible]
    for i in feasible_indexes:
        current = results[i]
        assert current.total_bytes is not None
        current_scope = (
            current.candidate.snapshot.guild,
            current.candidate.snapshot.board,
            current.candidate.snapshot.lineage,
            current.candidate.target_revision,
        )
        dominated = any(
            other.total_bytes is not None
            and other.total_bytes <= current.total_bytes
            and other.tail_events <= current.tail_events
            and (other.total_bytes < current.total_bytes
                 or other.tail_events < current.tail_events)
            and (
                other.candidate.snapshot.guild,
                other.candidate.snapshot.board,
                other.candidate.snapshot.lineage,
                other.candidate.target_revision,
            ) == current_scope
            for j, other in enumerate(results) if j != i and other.feasible
        )
        if not dominated:
            results[i] = FrontierResult(
                current.candidate, current.feasible, current.reason,
                current.snapshot_bytes, current.tail_bytes, current.total_bytes,
                current.tail_events, True,
            )
    return results
