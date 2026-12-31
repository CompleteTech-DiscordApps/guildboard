"""Compare scoped T12 target labels with independent command outcomes.

This is an offline reducer. It neither creates a workload nor changes conflict
policy or release gates. Identifiers are used only for joins and never copied
into the returned report.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Iterable


TARGETS = frozenset({"hot", "distributed"})
OUTCOMES = frozenset({"completed", "conflict", "unresolved"})


@dataclass(frozen=True)
class TargetLabel:
    guild: str
    board: str
    run: str
    command: str
    target: str


@dataclass(frozen=True)
class CommandOutcome:
    guild: str
    board: str
    run: str
    command: str
    delivery: str
    outcome: str


def summarize_hotspot_outcomes(
    labels: Iterable[TargetLabel], outcomes: Iterable[CommandOutcome]
) -> dict[str, object]:
    """Summarize per-board/run fractions against each supplied target cohort.

    The logical write key includes guild, board, run and command. Repeated
    deliveries with the same outcome collapse to one write; distinct outcomes
    remain contradictory and are reported unresolved. Fractions use the count
    of distinct, validly classified logical writes in that target cohort.
    """
    target_by_key: dict[tuple[str, str, str, str], str] = {}
    for row in labels:
        if type(row) is not TargetLabel or any(
            type(value) is not str or not value
            for value in (row.guild, row.board, row.run, row.command)
        ) or type(row.target) is not str or row.target not in TARGETS:
            raise ValueError("invalid target label")
        key = (row.guild, row.board, row.run, row.command)
        prior = target_by_key.get(key)
        if prior is not None and prior != row.target:
            raise ValueError("contradictory target labels")
        target_by_key[key] = row.target

    observed: dict[tuple[str, str, str, str], set[str]] = defaultdict(set)
    scopes: set[tuple[str, str, str]] = set()
    for row in outcomes:
        if type(row) is not CommandOutcome or any(
            type(value) is not str or not value
            for value in (row.guild, row.board, row.run, row.command, row.delivery)
        ) or row.outcome not in OUTCOMES:
            raise ValueError("invalid command outcome")
        key = (row.guild, row.board, row.run, row.command)
        observed[key].add(row.outcome)
        scopes.add(key[:3])
    scopes.update(key[:3] for key in target_by_key)

    rows: list[dict[str, object]] = []
    unclassified_rows: list[dict[str, object]] = []
    for guild, board, run in sorted(scopes):
        unclassified = sum(
            key[:3] == (guild, board, run) and key not in target_by_key
            for key in observed
        )
        if unclassified:
            unclassified_keys = [
                key for key in observed
                if key[:3] == (guild, board, run) and key not in target_by_key
            ]
            unclassified_rows.append({
                "guild": guild, "board": board, "run": run,
                "commands": unclassified,
                "contradictory": sum(len(observed[key]) > 1 for key in unclassified_keys),
                "unresolved": sum(
                    not observed[key] or observed[key] == {"unresolved"}
                    for key in unclassified_keys
                ),
            })
        for target in sorted(TARGETS):
            keys = sorted(
                (key for key, value in target_by_key.items()
                 if key[:3] == (guild, board, run) and value == target)
            )
            counts = {name: 0 for name in OUTCOMES}
            counts["missing_classification"] = 0
            counts["contradictory"] = 0
            for key in keys:
                result_set = observed.get(key, set())
                if not result_set:
                    counts["unresolved"] += 1
                elif len(result_set) > 1:
                    counts["contradictory"] += 1
                else:
                    counts[next(iter(result_set))] += 1
            denominator = len(keys)
            rows.append({
                "guild": guild,
                "board": board,
                "run": run,
                "target": target,
                "classified_commands": denominator,
                "completed": counts["completed"],
                "conflict": counts["conflict"],
                "unresolved": counts["unresolved"],
                "contradictory": counts["contradictory"],
                "conflict_fraction": counts["conflict"] / denominator if denominator else 0.0,
                "completion_fraction": counts["completed"] / denominator if denominator else 0.0,
            })
    return {"groups": rows, "unclassified": unclassified_rows}
