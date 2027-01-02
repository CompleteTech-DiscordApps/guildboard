"""Analyze a deterministic, synthetic two-guild policy-fence workload.

The input is an offered schedule plus observations carrying explicit ordering
witnesses. This module does not generate traffic, implement policy, or infer a
throughput budget.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Mapping, Sequence


Scope = tuple[str, str]
OUTCOMES = frozenset({"accepted", "missing", "old_generation_refusal"})


@dataclass(frozen=True)
class Fence:
    guild_id: str
    board_selector: str
    ordering_witness: int
    policy_generation: int

    @property
    def scope(self) -> Scope:
        return self.guild_id, self.board_selector


@dataclass(frozen=True)
class Offer:
    observation_id: str
    ordering_witness: int | None


@dataclass(frozen=True)
class Observation:
    guild_id: str
    board_selector: str
    observation_id: str
    ordering_witness: int | None
    outcome: str
    policy_generation: int

    @property
    def scope(self) -> Scope:
        return self.guild_id, self.board_selector


def analyze(
    *,
    observations: list[Observation] | tuple[Observation, ...],
    fences: list[Fence] | tuple[Fence, ...],
    offered_schedule: Mapping[Scope, Sequence[Offer]],
) -> dict[str, object]:
    """Partition scoped outcomes around each fence and detect stalled controls.

    ``ordering_witness`` is a fixture-defined total order: values below the
    fence witness are before it, values above are after it, and equality or a
    missing witness is ambiguous. No wall clock or arrival-order guess is used.
    Offers with no matching observation remain visible as missing in the output.
    """
    if not isinstance(offered_schedule, Mapping) or not offered_schedule:
        raise ValueError("offered schedule must be a nonempty mapping")
    for scope, count in offered_schedule.items():
        if (not isinstance(scope, tuple) or len(scope) != 2
                or not all(isinstance(part, str) and part for part in scope)):
            raise ValueError("offered schedule scopes must be (guild, board) pairs")
        if not isinstance(count, Sequence) or isinstance(count, (str, bytes)):
            raise ValueError("offered schedule values must be sequences of Offer")
        if any(not isinstance(offer, Offer) or not offer.observation_id for offer in count):
            raise ValueError("offered schedule entries must have nonempty Offer IDs")
        offer_ids = [offer.observation_id for offer in count]
        if len(set(offer_ids)) != len(offer_ids):
            raise ValueError("duplicate offered observation ID")

    fence_by_scope: dict[Scope, Fence] = {}
    for fence in fences:
        if not isinstance(fence, Fence) or fence.scope not in offered_schedule:
            raise ValueError("each fence must target an offered schedule scope")
        if fence.scope in fence_by_scope:
            raise ValueError("duplicate fence scope")
        if (isinstance(fence.ordering_witness, bool) or not isinstance(fence.ordering_witness, int)
                or isinstance(fence.policy_generation, bool) or not isinstance(fence.policy_generation, int)
                or fence.policy_generation < 1):
            raise ValueError("fence witness and generation must be valid integers")
        fence_by_scope[fence.scope] = fence

    seen: set[tuple[Scope, str]] = set()
    offers_by_scope = {scope: {offer.observation_id: offer for offer in offers}
                       for scope, offers in offered_schedule.items()}
    partitions: dict[Scope, dict[str, Counter[str]]] = {
        scope: {"before": Counter(), "after": Counter()} for scope in offered_schedule
    }
    ambiguous: Counter[Scope] = Counter()
    ambiguous_outcomes: dict[Scope, Counter[str]] = {scope: Counter() for scope in offered_schedule}
    observed_counts: Counter[Scope] = Counter()

    for observation in observations:
        if not isinstance(observation, Observation) or observation.scope not in offered_schedule:
            raise ValueError("observation has no matching offered schedule scope")
        if not isinstance(observation.observation_id, str) or not observation.observation_id:
            raise ValueError("observation IDs must be nonempty strings")
        key = (observation.scope, observation.observation_id)
        if key in seen:
            raise ValueError("duplicate observation")
        offer = offers_by_scope[observation.scope].get(observation.observation_id)
        if offer is None:
            raise ValueError("observation is absent from offered schedule")
        if offer.ordering_witness != observation.ordering_witness:
            raise ValueError("observation ordering witness differs from offered schedule")
        seen.add(key)
        observed_counts[observation.scope] += 1
        if not isinstance(observation.outcome, str) or observation.outcome not in OUTCOMES:
            raise ValueError("unknown observation outcome")
        if isinstance(observation.policy_generation, bool) or not isinstance(observation.policy_generation, int):
            raise ValueError("observation generation must be an integer")

        fence = fence_by_scope.get(observation.scope)
        witness = observation.ordering_witness
        if fence is None:
            side = "after"
        elif witness is None or witness == fence.ordering_witness:
            ambiguous[observation.scope] += 1
            ambiguous_outcomes[observation.scope][observation.outcome] += 1
            continue
        elif witness < fence.ordering_witness:
            side = "before"
        else:
            side = "after"

        if fence is not None and observation.outcome == "accepted":
            if side == "after" and observation.policy_generation < fence.policy_generation:
                raise ValueError("post-fence acceptance uses an old generation")
        if fence is not None and observation.outcome == "old_generation_refusal":
            if observation.policy_generation >= fence.policy_generation:
                raise ValueError("old-generation refusal must carry an older generation")
        partitions[observation.scope][side][observation.outcome] += 1

    boards: dict[Scope, dict[str, object]] = {}
    for scope, offers in offered_schedule.items():
        total = len(offers)
        observed = observed_counts[scope]
        counts = partitions[scope]
        ambiguous_count = ambiguous[scope]
        unobserved = set(offers_by_scope[scope]) - {identifier for item_scope, identifier in seen
                                                    if item_scope == scope}
        missing_before = 0
        missing_after = 0
        missing_ambiguous = 0
        fence = fence_by_scope.get(scope)
        for identifier in unobserved:
            witness = offers_by_scope[scope][identifier].ordering_witness
            if fence is None:
                missing_after += 1
            elif witness is None or witness == fence.ordering_witness:
                missing_ambiguous += 1
            elif witness < fence.ordering_witness:
                missing_before += 1
            else:
                missing_after += 1
        boards[scope] = {
            "offered": total,
            "observed": observed,
            "before": {key: counts["before"][key] for key in sorted(OUTCOMES)},
            "after": {key: counts["after"][key] for key in sorted(OUTCOMES)},
            "missing_unobserved": {"before": missing_before, "after": missing_after,
                                   "ambiguous_ordering": missing_ambiguous},
            "ambiguous_ordering": ambiguous_count,
            "ambiguous_outcomes": {
                key: ambiguous_outcomes[scope][key] for key in sorted(OUTCOMES)
            },
        }

    affected_progress = sum(
        partitions[scope]["after"]["accepted"] for scope in fence_by_scope
    )
    # A control is independent only when it belongs to another guild and its
    # explicit ordering witness is after the fence. Keep the count scoped to
    # each fence so a control for one fenced guild cannot validate another.
    control_progress_by_fence: dict[Scope, int] = {}
    for fence_scope, fence in fence_by_scope.items():
        control_progress_by_fence[fence_scope] = sum(
            1 for observation in observations
            if observation.outcome == "accepted"
            and observation.guild_id != fence.guild_id
            and observation.ordering_witness is not None
            and observation.ordering_witness > fence.ordering_witness
        )
    independent_control_progress = len({
        (observation.scope, observation.observation_id)
        for observation in observations
        if observation.outcome == "accepted"
        and observation.ordering_witness is not None
        and any(
            observation.guild_id != fence.guild_id
            and observation.ordering_witness > fence.ordering_witness
            for fence in fence_by_scope.values()
        )
    })
    stalled = any(
        any(offer.ordering_witness is not None
            and offer.ordering_witness > fence_by_scope[scope].ordering_witness
            for offer in offered_schedule[scope])
        and partitions[scope]["after"]["accepted"] == 0
        and control_progress_by_fence[scope] > 0
        for scope in fence_by_scope
    )
    return {
        "boards": boards,
        "affected_post_fence_progress": affected_progress,
        "independent_control_progress": independent_control_progress,
        "control_stalled": stalled,
    }
