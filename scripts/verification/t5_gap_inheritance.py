"""Verify receipt coverage provenance across synthetic recovery inventories.

This module compares supplied observations only. It does not replay content,
change storage, establish trusted cut proofs, or declare a deployment recovered.
"""

from dataclasses import dataclass
from enum import Enum
from typing import Mapping, Sequence


class Coverage(str, Enum):
    COMPLETE = "complete"
    UNKNOWN = "unknown"


class Transition(str, Enum):
    DISASTER = "disaster_promotion"
    DOCUMENT_RESTORE = "document_restore"
    RESTART = "ordinary_restart"
    CHECKPOINT = "checkpoint"


@dataclass(frozen=True)
class Lineage:
    receipt_ids: frozenset[str]
    coverage: Coverage


@dataclass(frozen=True)
class Inventory:
    guild_id: str
    board_id: str
    lineages: Mapping[str, Lineage]


@dataclass(frozen=True)
class StepResult:
    transition: Transition
    additional_losses: Mapping[str, frozenset[str]]
    inherited_gaps: frozenset[str]
    unknown_lineages: frozenset[str]


@dataclass(frozen=True)
class ChainResult:
    steps: tuple[StepResult, ...]
    errors: tuple[str, ...]

    @property
    def ok(self) -> bool:
        return not self.errors


@dataclass
class _History:
    known_receipts: set[str]
    unknown: bool


def _valid_inventory(inventory: object, label: str, errors: list[str]) -> bool:
    if not isinstance(inventory, Inventory):
        errors.append(f"{label} inventory has an invalid shape")
        return False
    if (not isinstance(inventory.guild_id, str) or not inventory.guild_id
            or not isinstance(inventory.board_id, str) or not inventory.board_id):
        errors.append(f"{label} inventory has an invalid scope")
        return False
    if not isinstance(inventory.lineages, Mapping):
        errors.append(f"{label} inventory lineages must be a mapping")
        return False
    valid = True
    for lineage_id, lineage in inventory.lineages.items():
        if not isinstance(lineage_id, str) or not lineage_id:
            errors.append(f"{label} inventory has an invalid lineage ID")
            valid = False
        if not isinstance(lineage, Lineage):
            errors.append(f"{label} inventory lineage entry has an invalid shape")
            valid = False
            continue
        if not isinstance(lineage.coverage, Coverage):
            errors.append(f"{label} inventory lineage {lineage_id!r} has invalid coverage")
            valid = False
        if not isinstance(lineage.receipt_ids, (set, frozenset)) or any(
            not isinstance(receipt_id, str) or not receipt_id
            for receipt_id in lineage.receipt_ids
        ):
            errors.append(f"{label} inventory lineage {lineage_id!r} has invalid receipt IDs")
            valid = False
    return valid


def classify_absence(inventory: Inventory, lineage_id: str, receipt_id: str) -> str:
    """Classify one identity from supplied coverage; retained receipts take priority."""
    lineage = inventory.lineages.get(lineage_id)
    if lineage is not None and receipt_id in lineage.receipt_ids:
        return "retained"
    if lineage is not None and lineage.coverage is Coverage.COMPLETE:
        return "lineage_changed"
    return "dependency_unavailable"


def verify_chain(
    inventories: Sequence[Inventory], transitions: Sequence[Transition]
) -> ChainResult:
    """Compare each before/after inventory and reject completeness that erases gaps.

    A lineage's uncertainty is sticky across all transitions. Receipt evidence is
    tracked by scoped lineage ID, including during cuts where a lineage is omitted.
    """
    errors: list[str] = []
    if not isinstance(inventories, Sequence) or len(inventories) < 1:
        return ChainResult((), ("at least one inventory is required",))
    if not isinstance(transitions, Sequence) or len(transitions) != len(inventories) - 1:
        return ChainResult((), ("one transition is required between each inventory",))
    for index, inventory in enumerate(inventories):
        _valid_inventory(inventory, f"inventory {index}", errors)
    if errors:
        return ChainResult((), tuple(errors))

    scope = (inventories[0].guild_id, inventories[0].board_id)
    for index, inventory in enumerate(inventories[1:], 1):
        if (inventory.guild_id, inventory.board_id) != scope:
            errors.append(f"inventory {index} scope does not match the chain scope")
    for index, transition in enumerate(transitions):
        if not isinstance(transition, Transition):
            errors.append(f"transition {index} is invalid")
    if errors:
        return ChainResult((), tuple(errors))

    history: dict[str, _History] = {}
    for lineage_id, lineage in inventories[0].lineages.items():
        history[lineage_id] = _History(
            known_receipts=set(lineage.receipt_ids),
            unknown=lineage.coverage is Coverage.UNKNOWN,
        )

    results: list[StepResult] = []
    for step_index, transition in enumerate(transitions):
        before = inventories[step_index]
        after = inventories[step_index + 1]
        losses: dict[str, frozenset[str]] = {}
        inherited_gaps: set[str] = set()
        unknown_lineages: set[str] = set()

        for lineage_id, prior in history.items():
            before_lineage = before.lineages.get(lineage_id)
            after_lineage = after.lineages.get(lineage_id)
            previous_receipts = set(before_lineage.receipt_ids) if before_lineage else set()
            current_receipts = set(after_lineage.receipt_ids) if after_lineage else set()
            lost = previous_receipts - current_receipts
            if lost:
                losses[lineage_id] = frozenset(lost)

            omitted = after_lineage is None
            became_unknown = (
                prior.unknown
                or (before_lineage is not None and before_lineage.coverage is Coverage.UNKNOWN)
                or (after_lineage is not None and after_lineage.coverage is Coverage.UNKNOWN)
                or bool(lost)
                or omitted
            )
            if became_unknown:
                inherited_gaps.add(lineage_id)
                unknown_lineages.add(lineage_id)
                if after_lineage is not None and after_lineage.coverage is Coverage.COMPLETE:
                    errors.append(
                        f"step {step_index}: false completeness claim for lineage {lineage_id!r}"
                    )
            prior.known_receipts.update(previous_receipts)
            prior.known_receipts.update(current_receipts)
            prior.unknown = became_unknown

        for lineage_id, lineage in after.lineages.items():
            if lineage_id not in history:
                history[lineage_id] = _History(
                    known_receipts=set(lineage.receipt_ids),
                    unknown=lineage.coverage is Coverage.UNKNOWN,
                )
                if lineage.coverage is Coverage.UNKNOWN:
                    inherited_gaps.add(lineage_id)
                    unknown_lineages.add(lineage_id)
            else:
                history[lineage_id].known_receipts.update(lineage.receipt_ids)

        results.append(StepResult(
            transition=transition,
            additional_losses=losses,
            inherited_gaps=frozenset(inherited_gaps),
            unknown_lineages=frozenset(unknown_lineages),
        ))

    return ChainResult(tuple(results), tuple(errors))
