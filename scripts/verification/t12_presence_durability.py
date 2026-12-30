"""Model evidence for separating transient presence from durable board history.

The fixture compares two synthetic runs with equal accepted edits and different
presence observations. It does not define a presence protocol or prove runtime
storage behavior.
"""

from __future__ import annotations

import argparse
import json
from copy import deepcopy
from dataclasses import dataclass, field
from typing import NoReturn


@dataclass
class Board:
    """Small durable-history model with an intentionally separate live cursor."""

    revision: int = 0
    elements: dict[str, str] = field(default_factory=dict)
    accepted_events: list[dict[str, object]] = field(default_factory=list)
    receipts: list[str] = field(default_factory=list)
    snapshots: list[dict[str, object]] = field(default_factory=list)
    outbox: list[dict[str, object]] = field(default_factory=list)
    live_cursor: dict[str, object] | None = None

    def accept_edit(self, operation_id: str, element_id: str, value: str) -> None:
        self.revision += 1
        event = {
            "revision": self.revision,
            "operationId": operation_id,
            "elementId": element_id,
            "value": value,
        }
        self.elements[element_id] = value
        self.accepted_events.append(deepcopy(event))
        self.receipts.append(operation_id)
        self.outbox.append(deepcopy(event))

    def presence(self, cursor: dict[str, object], *, faulty_revision: bool = False) -> None:
        self.live_cursor = deepcopy(cursor)
        if faulty_revision:
            self.revision += 1

    def snapshot(self, *, faulty_presence_field: bool = False) -> None:
        snapshot: dict[str, object] = {
            "revision": self.revision,
            "elements": deepcopy(self.elements),
        }
        if faulty_presence_field and self.live_cursor is not None:
            snapshot["cursor"] = deepcopy(self.live_cursor)
        self.snapshots.append(snapshot)

    def disconnect(self) -> None:
        self.live_cursor = None

    def admit_fresh(self) -> dict[str, object]:
        # A fresh admission reconstructs only the durable snapshot and event tail.
        restored: dict[str, object] = {}
        if self.snapshots:
            restored.update(deepcopy(self.snapshots[-1]["elements"]))
        for event in self.accepted_events:
            if event["revision"] > (self.snapshots[-1]["revision"] if self.snapshots else 0):
                restored[str(event["elementId"])] = str(event["value"])
        return {"revision": self.revision, "elements": restored, "cursor": None}

    def durable_projection(self) -> dict[str, object]:
        """Return a canonical board view that excludes live in-memory presence."""
        return {
            "revision": self.revision,
            "elements": deepcopy(self.elements),
            "acceptedEvents": deepcopy(self.accepted_events),
            "receipts": sorted(self.receipts),
            "snapshots": deepcopy(self.snapshots),
            "outbox": deepcopy(self.outbox),
        }


def _canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _run(presence: tuple[dict[str, object], ...], *, faulty: str | None = None) -> dict[str, object]:
    board = Board()
    for index, cursor in enumerate(presence):
        board.presence(cursor, faulty_revision=faulty == "revision" and index == 0)
    board.accept_edit("edit-1", "shape-1", "accepted-value")
    board.snapshot(faulty_presence_field=faulty == "snapshot")
    board.disconnect()
    fresh = board.admit_fresh()
    # One real edit must affect every paired history equally.
    board.accept_edit("edit-2", "shape-2", "second-accepted-value")
    return {"projection": board.durable_projection(), "freshAdmission": fresh}


def compare() -> dict[str, object]:
    left = _run(({"x": 4, "y": 8, "selection": ["shape-1"]},))
    right = _run(({"x": 91, "y": 17, "selection": ["shape-2"]}, {"x": 12, "y": 3}))
    projections_equal = _canonical(left["projection"]) == _canonical(right["projection"])
    projection_parts = {
        name: _canonical(left["projection"][name]) == _canonical(right["projection"][name])
        for name in ("revision", "acceptedEvents", "receipts", "snapshots", "outbox", "elements")
    }
    fresh_equal = _canonical(left["freshAdmission"]) == _canonical(right["freshAdmission"])
    control_before = Board().durable_projection()
    control_a = Board()
    control_b = Board()
    control_a.accept_edit("control-edit", "control-shape", "accepted-control")
    control_b.accept_edit("control-edit", "control-shape", "accepted-control")
    control_changes = all(
        _canonical(control_before) != _canonical(board.durable_projection())
        for board in (control_a, control_b)
    ) and _canonical(control_a.durable_projection()) == _canonical(control_b.durable_projection())
    revision_fault = _run(({"x": 1, "y": 2},), faulty="revision")["projection"]
    snapshot_fault = _run(({"x": 1, "y": 2},), faulty="snapshot")["projection"]
    return {
        "evidenceClass": "model",
        "scenario": "paired presence durability comparison",
        "presenceTrafficVaries": True,
        "acceptedEditsIdentical": True,
        "canonicalProjectionsMatch": projections_equal,
        "durableProjectionPartsMatch": projection_parts,
        "freshAdmissionsMatchWithoutOldCursor": fresh_equal
        and left["freshAdmission"]["cursor"] is None
        and right["freshAdmission"]["cursor"] is None,
        "acceptedEditControlChangesBoth": control_changes,
        "faultsDetected": {
            "presenceRevisionIncrement": revision_fault["revision"] != 2,
            "snapshotCursorField": any("cursor" in item for item in snapshot_fault["snapshots"]),
        },
        "cuts": ["after first accepted edit and snapshot", "after second accepted edit"],
        "limitations": [
            "Synthetic in-process model only; no Discord, server, database, or device was exercised.",
            "No presence wire schema, expiration interval, or delivery order is specified.",
            "Runtime persistence and integration claims remain unproven and need independent review and applicable CI.",
        ],
    }


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        super().error("invalid command arguments")


def main(argv: list[str] | None = None) -> int:
    parser = _Parser(prog="t12_presence_durability.py", allow_abbrev=False)
    parser.parse_args(argv)
    result = compare()
    print(_canonical(result))
    successful = (
        all(result["faultsDetected"].values())
        and result["canonicalProjectionsMatch"]
        and all(result["durableProjectionPartsMatch"].values())
        and result["freshAdmissionsMatchWithoutOldCursor"]
        and result["acceptedEditControlChangesBoth"]
    )
    return 0 if successful else 1


if __name__ == "__main__":
    raise SystemExit(main())
