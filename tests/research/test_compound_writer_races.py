"""Finite research-model schedules for compound writers, not runtime evidence."""
from copy import deepcopy
from itertools import permutations
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "research-fixtures" / "collaboration"))
from model import Board, Change, Command, Context, Receipt, Replica  # noqa: E402


WRITERS = {
    "compound": (Context(actor="writer-compound"),
                 Command("op-compound", (Change("A", 0, 11), Change("B", 0, 12)))),
    "update-A": (Context(actor="writer-A"),
                 Command("op-A", (Change("A", 0, 21),))),
    "delete-B": (Context(actor="writer-B"),
                 Command("op-B-delete", (Change("B", 0, None),))),
}


def expected_winners(order):
    """Independent serial footprint oracle; intentionally does not call Board."""
    footprints = {
        "compound": frozenset(("A", "B")),
        "update-A": frozenset(("A",)),
        "delete-B": frozenset(("B",)),
    }
    claimed = set()
    accepted = []
    for writer in order:
        if claimed.isdisjoint(footprints[writer]):
            accepted.append(writer)
            claimed.update(footprints[writer])
    return accepted


def expected_element_values(winners):
    values = {"A": (0, 0), "B": (0, 0), "C": (0, 0)}
    changes = {
        "compound": {"A": (1, 11), "B": (1, 12)},
        "update-A": {"A": (1, 21)},
        "delete-B": {"B": (1, None)},
    }
    for winner in winners:
        values.update(changes[winner])
    return values


def expected_events(winners):
    state = {"A": (0, 0), "B": (0, 0)}
    changes = {
        "compound": {"A": (1, 11), "B": (1, 12)},
        "update-A": {"A": (1, 21)},
        "delete-B": {"B": (1, None)},
    }
    events = []
    for revision, winner in enumerate(winners, 1):
        state.update(changes[winner])
        events.append({"lineage": "lineage-A", "revision": revision,
                       "changes": deepcopy(changes[winner])})
    return events


class CompoundWriterRaces(unittest.TestCase):
    def test_all_submission_orders_match_independent_footprint_oracle(self):
        for order in permutations(WRITERS):
            with self.subTest(order=order):
                board = Board()
                winners = expected_winners(order)
                expected_events_so_far = []
                expected_revision = 0
                expected_values = {"A": (0, 0), "B": (0, 0), "C": (0, 0)}
                expected_receipts = {}

                for writer in order:
                    ctx, cmd = WRITERS[writer]
                    if writer in winners:
                        expected_revision += 1
                        expected_events_so_far = expected_events(winners[:expected_revision])
                        expected_values = expected_element_values(winners[:expected_revision])
                        receipt = Receipt(cmd.operation, "board-A", "lineage-A", expected_revision, 1)
                        expected_receipts[("guild-A", "board-A", "lineage-A", ctx.actor,
                                           cmd.operation)] = (cmd.digest(), receipt)
                        self.assertEqual(board.submit(ctx, cmd), ("ACCEPTED", receipt))
                    else:
                        before = board.observable()
                        self.assertEqual(board.submit(ctx, cmd), ("CONFLICT", None))
                        self.assertEqual(board.observable(), before)

                    self.assertEqual(board.elements, expected_values)
                    self.assertEqual(board.revision, expected_revision)
                    self.assertEqual(board.receipts, expected_receipts)
                    self.assertEqual(board.events, expected_events_so_far)

                self.assertEqual(board.events, expected_events(winners))
                self.assertEqual(board.elements, expected_element_values(winners))
                self.assertEqual(board.revision, len(winners))

                first_replica, second_replica = Replica(), Replica()
                events = board.events
                for event in events:
                    first_replica.deliver(event)
                for event in reversed(events):
                    second_replica.deliver(event)
                for replica in (first_replica, second_replica):
                    self.assertEqual(replica.lineage, board.lineage)
                    self.assertEqual(replica.revision, board.revision)
                    self.assertEqual(replica.elements, board.elements)
                    self.assertEqual(replica.pending, {})

                if winners:
                    winner = winners[0]
                    ctx, cmd = WRITERS[winner]
                    before_retry = board.observable()
                    self.assertEqual(board.submit(ctx, cmd),
                                     ("ACCEPTED", expected_receipts[("guild-A", "board-A",
                                                                     "lineage-A", ctx.actor,
                                                                     cmd.operation)][1]))
                    self.assertEqual(board.observable(), before_retry)


if __name__ == "__main__":
    unittest.main()
