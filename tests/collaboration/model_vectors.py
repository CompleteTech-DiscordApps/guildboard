"""Emit bounded scalar histories from the existing element-strategy experiment."""

from dataclasses import asdict, replace
from itertools import permutations
import json
from pathlib import Path
import sys

# Isolated Python omits the checkout from its import path. Add only the fixture.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "research-fixtures" / "collaboration"))
from model import Board, Change, Command, Context


def schedules():
    # All actors use the same operation ID at base zero. A stale board base
    # still permits independent edits when the target version matches.
    edits = [
        (Context(actor=f"actor-{key}"), Command("edit", (Change(key, 0, value),)))
        for key, value in zip("ABC", (-7, 0, 11))
    ]
    for order in permutations(edits):
        actor, first = order[0]
        target = first.changes[0].element
        name = "".join(command.changes[0].element for _, command in order)
        delete = Command("remove", (Change(target, 1, None),), base=3)
        yield f"disjoint-{name}", [
            *order,
            (actor, first),
            (actor, replace(first, changes=(Change(target, 0, 42),))),
            (actor, Command("behind", (Change(target, 0, 5),), base=3)),
            (actor, Command("ahead", (Change(target, 2, 5),), base=3)),
            (actor, delete),
            (actor, delete),
            # Even the exact tombstone version must not allow resurrection.
            (actor, Command("revive", (Change(target, 2, 6),), base=4)),
        ]

    # Each losing compound has a valid first change and conflicts only on C.
    # Both orders must preserve the untouched target of the losing actor.
    left = (Context(actor="left"), Command("move", (Change("A", 0, 8), Change("C", 0, 9))))
    right = (Context(actor="right"), Command("move", (Change("B", 0, 4), Change("C", 0, None))))
    for winner, loser in permutations((left, right)):
        yield f"overlap-{winner[0].actor}", [winner, loser]


def history(name, schedule):
    board = Board(strategy="element")
    initial = {
        "elements": board.observable()[0],
        "lineage": board.lineage,
        "revision": board.revision,
    }
    steps = []
    for context, command in schedule:
        status, receipt = board.submit(context, command)
        elements, receipts, events, revision = board.observable()
        steps.append({
            "actor": context.actor,
            "command": asdict(command),
            "digest": command.digest(),
            "status": status,
            "receipt": receipt.revision if receipt else None,
            "state": {
                "revision": revision,
                "elements": elements,
                "receipts": [
                    (identity, digest, stored.revision)
                    for identity, (digest, stored) in receipts.items()
                ],
                "events": events,
            },
        })
    return {"name": name, "initial": initial, "steps": steps}


if __name__ == "__main__":
    print(json.dumps([history(*case) for case in schedules()], sort_keys=True, allow_nan=False))
