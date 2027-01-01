"""Measure operation-mix deviation across bounded offered-schedule prefixes.

This is fixture accounting only. It observes scheduled offers, not assignment,
generator throughput, runtime acceptance, starts, completions, or service capacity.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
from fractions import Fraction
from itertools import islice

from scripts.verification.t12_offered_schedule import Offer, offered_schedule


def _fraction_text(value: Fraction) -> str:
    return str(value.numerator) if value.denominator == 1 else f"{value.numerator}/{value.denominator}"


def _weights(proportions: Mapping[str, int | Fraction]) -> dict[str, Fraction]:
    if not isinstance(proportions, Mapping) or not proportions:
        raise ValueError("proportions must be a nonempty mapping")
    weights: dict[str, Fraction] = {}
    for operation, value in proportions.items():
        if not isinstance(operation, str) or not operation:
            raise ValueError("operation names must be nonempty strings")
        if type(value) is int:
            weight = Fraction(value)
        elif isinstance(value, Fraction):
            weight = value
        else:
            raise ValueError("weights must use exact rational values")
        if weight < 0:
            raise ValueError("weights must be nonnegative")
        weights[operation] = weight
    if sum(weights.values(), Fraction()) != 1:
        raise ValueError("weights must sum to exactly one")
    return dict(sorted(weights.items()))


def _new_scope(weights: Mapping[str, Fraction]) -> dict:
    return {
        "offered_count": 0,
        "counts": Counter(),
        "unknown": Counter(),
        "first_deadline_ns": None,
        "last_deadline_ns": None,
        "operation_deviations": {
            operation: {
                "count": 0,
                "weight": weight,
                "max_positive": None,
                "max_negative": None,
            }
            for operation, weight in weights.items()
        },
        "max_positive": None,
        "max_negative": None,
    }


def _extreme(operation: str, deviation: Fraction, deadline: int) -> dict[str, object]:
    return {
        "operation": operation,
        "deviation": _fraction_text(deviation),
        "deadline_ns": deadline,
    }


def _observe_prefix(scope: dict, weights: Mapping[str, Fraction], deadline: int) -> None:
    if scope["first_deadline_ns"] is None:
        scope["first_deadline_ns"] = deadline
    scope["last_deadline_ns"] = deadline
    total = scope["offered_count"]
    for operation, weight in weights.items():
        count = scope["counts"][operation]
        deviation = Fraction(count, total) - weight
        detail = scope["operation_deviations"][operation]
        detail["count"] = count
        if deviation > 0:
            candidate = {"deviation": _fraction_text(deviation), "deadline_ns": deadline}
            old = detail["max_positive"]
            if old is None or deviation > Fraction(old["deviation"]):
                detail["max_positive"] = candidate
            old_all = scope["max_positive"]
            if old_all is None or deviation > Fraction(old_all["deviation"]):
                scope["max_positive"] = _extreme(operation, deviation, deadline)
        elif deviation < 0:
            candidate = {"deviation": _fraction_text(deviation), "deadline_ns": deadline}
            old = detail["max_negative"]
            if old is None or deviation < Fraction(old["deviation"]):
                detail["max_negative"] = candidate
            old_all = scope["max_negative"]
            if old_all is None or deviation < Fraction(old_all["deviation"]):
                scope["max_negative"] = _extreme(operation, deviation, deadline)


def _flush_batch(
    overall: dict,
    boards: dict[tuple[int, int], dict],
    overall_batch: Counter[str],
    board_batch: dict[tuple[int, int], Counter[str]],
    deadline: int,
    weights: Mapping[str, Fraction],
) -> None:
    if not overall_batch:
        return
    for scope, batch in [(overall, overall_batch), *[
        (boards[key], board_batch[key]) for key in sorted(board_batch)
    ]]:
        amount = sum(batch.values())
        scope["offered_count"] += amount
        for operation, count in batch.items():
            scope["counts"][operation] += count
            if operation not in weights:
                scope["unknown"][operation] += count
        _observe_prefix(scope, weights, deadline)


def _public_scope(scope: dict) -> dict[str, object]:
    return {
        "offered_count": scope["offered_count"],
        "first_deadline_ns": scope["first_deadline_ns"],
        "last_deadline_ns": scope["last_deadline_ns"],
        "counts": {key: scope["counts"][key] for key in sorted(scope["counts"])},
        "unknown_operations": {key: scope["unknown"][key] for key in sorted(scope["unknown"])},
        "operation_deviations": {
            operation: {
                "count": detail["count"],
                "weight": _fraction_text(detail["weight"]),
                "max_positive": detail["max_positive"],
                "max_negative": detail["max_negative"],
            }
            for operation, detail in scope["operation_deviations"].items()
        },
        "max_positive": scope["max_positive"],
        "max_negative": scope["max_negative"],
    }


def analyze_schedule_prefix(
    offers: Iterable[Offer],
    proportions: Mapping[str, int | Fraction],
    *,
    max_offers: int,
    expected_offers: int | None = None,
) -> dict[str, object]:
    """Report exact-share extrema at each distinct scheduled deadline.

    A deadline's offers are accumulated as one batch before any deviation is
    measured, so iteration order within a simultaneous offer group is immaterial.
    The required ``max_offers`` bound rejects an input as soon as it yields one
    item beyond that limit. Board identity includes both guild and board index.
    Unknown operation names remain in counts and in the denominator, and are
    listed explicitly rather than assigned an invented target weight.
    """
    if type(max_offers) is not int or max_offers <= 0:
        raise ValueError("max_offers must be a positive integer")
    if expected_offers is not None and (type(expected_offers) is not int or expected_offers < 0):
        raise ValueError("expected_offers must be a nonnegative integer")
    weights = _weights(proportions)
    overall = _new_scope(weights)
    boards: dict[tuple[int, int], dict] = {}
    overall_batch: Counter[str] = Counter()
    board_batch: dict[tuple[int, int], Counter[str]] = {}
    batch_deadline: int | None = None
    previous_deadline: int | None = None
    offered_count = 0

    for item in offers:
        if offered_count >= max_offers:
            raise ValueError("input exceeds max_offers")
        if not isinstance(item, Offer):
            raise ValueError("offers must contain Offer values")
        deadline = item.deadline_ns
        if type(deadline) is not int or deadline < 0:
            raise ValueError("deadline must be a nonnegative integer")
        if previous_deadline is not None and deadline < previous_deadline:
            raise ValueError("deadlines must be nondecreasing")
        if (type(item.guild_index) is not int or item.guild_index < 0
                or type(item.board_index) is not int or item.board_index < 0):
            raise ValueError("board scope indices must be nonnegative integers")
        if not isinstance(item.operation, str) or not item.operation:
            raise ValueError("operation names must be nonempty strings")
        if batch_deadline is not None and deadline != batch_deadline:
            _flush_batch(overall, boards, overall_batch, board_batch, batch_deadline, weights)
            overall_batch.clear()
            board_batch.clear()
        batch_deadline = deadline
        previous_deadline = deadline
        offered_count += 1
        overall_batch[item.operation] += 1
        key = (item.guild_index, item.board_index)
        board_batch.setdefault(key, Counter())[item.operation] += 1
        boards.setdefault(key, _new_scope(weights))

    if batch_deadline is not None:
        _flush_batch(overall, boards, overall_batch, board_batch, batch_deadline, weights)
    if expected_offers is not None and offered_count > expected_offers:
        raise ValueError("offered count exceeds expected_offers")
    return {
        "evidence": "fixture",
        "offered_count": offered_count,
        "expected_offers": expected_offers,
        "complete": None if expected_offers is None else offered_count == expected_offers,
        "overall": _public_scope(overall),
        "boards": [
            {"guild_index": guild, "board_index": board, **_public_scope(boards[guild, board])}
            for guild, board in sorted(boards)
        ],
    }


def registered_profile_prefix(profile_id: str, *, max_offers: int) -> dict[str, object]:
    """Analyze a bounded prefix using the registered T12 offered mix weights."""
    from scripts.verification.t12_offered_schedule import _profiles, _MATRIX

    if type(max_offers) is not int or max_offers <= 0:
        raise ValueError("max_offers must be a positive integer")
    profile = _profiles(_MATRIX).get(profile_id)
    if profile is None:
        raise ValueError("unknown load profile")
    expected = (profile["guilds"] * profile["boards_per_guild"]
                * profile["editors_per_board"] * profile["operations_per_editor_second"]
                * profile["duration_seconds"])
    return analyze_schedule_prefix(
        islice(offered_schedule(profile_id), max_offers),
        {"modify": Fraction(7, 10), "create": Fraction(3, 20),
         "delete": Fraction(1, 10), "compound": Fraction(1, 20)},
        max_offers=max_offers,
        expected_offers=expected,
    )
