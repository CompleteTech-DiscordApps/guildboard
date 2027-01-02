"""Scoped receipt identity grid over the scalar collaboration model.

This exercises serialized synthetic model schedules, not SQL or live integration.
"""
from dataclasses import replace
import importlib.util
from pathlib import Path
import sys
import unittest


MODEL_PATH = Path(__file__).resolve().parents[2] / "research-fixtures/collaboration/model.py"
SPEC = importlib.util.spec_from_file_location("collaboration_receipt_identity_model", MODEL_PATH)
model = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = model
SPEC.loader.exec_module(model)
Board, Change, Command, Context, Receipt = (
    model.Board, model.Change, model.Command, model.Context, model.Receipt
)


class ReceiptIdentityGrid(unittest.TestCase):
    def test_shared_operation_label_is_scoped_across_actors_and_boards(self):
        board_a, board_b = Board(), Board()
        board_b.board = "board-B"
        context_a = Context(actor="actor-A")
        context_b = Context(actor="actor-B")
        label = "shared-operation"

        a_first = Command(label, (Change("A", 0, 11),), board="board-A", base=0)
        b_first = Command(label, (Change("A", 0, 21),), board="board-B", base=0)
        a_second_actor = Command(label, (Change("A", 1, 12),), board="board-A", base=1)
        b_second_actor = Command(label, (Change("B", 0, 22),), board="board-B", base=1)
        a_changed = replace(a_first, changes=(Change("A", 0, 99),))

        def expected(elements, receipt_rows, events, revision):
            receipts = {
                ("guild-A", board_id, "lineage-A", actor, label): (digest, receipt)
                for board_id, actor, digest, receipt in receipt_rows
            }
            return elements, receipts, events, revision

        def call(board, context, command, result_expected, receipt_expected, state_expected):
            result, receipt = board.submit(context, command)
            self.assertEqual((result, receipt), (result_expected, receipt_expected))
            self.assertEqual(board.observable(), state_expected)
            self.assertEqual(
                [receipt for _, receipt in board.receipts.values()],
                [receipt for _, (_, receipt) in state_expected[1].items()],
            )
            self.assertEqual(board.events, state_expected[2])

        empty_a = board_a.observable()
        empty_b = board_b.observable()
        receipt_a1 = Receipt(label, "board-A", "lineage-A", 1, 1)
        receipt_b1 = Receipt(label, "board-B", "lineage-A", 1, 1)
        receipt_a2 = Receipt(label, "board-A", "lineage-A", 2, 1)
        receipt_b2 = Receipt(label, "board-B", "lineage-A", 2, 1)

        call(board_a, context_a, a_first, "ACCEPTED", receipt_a1,
             expected({"A": (1, 11), "B": (0, 0), "C": (0, 0)},
                      [("board-A", "actor-A", a_first.digest(), receipt_a1)],
                      [{"lineage": "lineage-A", "revision": 1, "changes": {"A": (1, 11)}}], 1))
        call(board_b, context_a, b_first, "ACCEPTED", receipt_b1,
             expected({"A": (1, 21), "B": (0, 0), "C": (0, 0)},
                      [("board-B", "actor-A", b_first.digest(), receipt_b1)],
                      [{"lineage": "lineage-A", "revision": 1, "changes": {"A": (1, 21)}}], 1))
        call(board_a, context_b, a_second_actor, "ACCEPTED", receipt_a2,
             expected({"A": (2, 12), "B": (0, 0), "C": (0, 0)},
                      [("board-A", "actor-A", a_first.digest(), receipt_a1),
                       ("board-A", "actor-B", a_second_actor.digest(), receipt_a2)],
                      [{"lineage": "lineage-A", "revision": 1, "changes": {"A": (1, 11)}},
                       {"lineage": "lineage-A", "revision": 2, "changes": {"A": (2, 12)}}], 2))
        call(board_b, context_b, b_second_actor, "ACCEPTED", receipt_b2,
             expected({"A": (1, 21), "B": (1, 22), "C": (0, 0)},
                      [("board-B", "actor-A", b_first.digest(), receipt_b1),
                       ("board-B", "actor-B", b_second_actor.digest(), receipt_b2)],
                      [{"lineage": "lineage-A", "revision": 1, "changes": {"A": (1, 21)}},
                       {"lineage": "lineage-A", "revision": 2, "changes": {"B": (1, 22)}}], 2))

        # Actor B advanced the same element after actor A's original acceptance.
        # An exact retry returns actor A's revision-1 receipt without a new event.
        state_a_after_other_actor = board_a.observable()
        call(board_a, context_a, a_first, "ACCEPTED", receipt_a1, state_a_after_other_actor)

        # Reusing actor A's identity with a changed digest conflicts and leaves
        # content, both receipts, revision and events untouched.
        call(board_a, context_a, a_changed, "IDEMPOTENCY_CONFLICT", None,
             state_a_after_other_actor)
        call(board_b, context_a, b_first, "ACCEPTED", receipt_b1, board_b.observable())

        self.assertEqual(empty_a[3], 0)
        self.assertEqual(empty_b[3], 0)
        self.assertEqual([r.revision for _, r in board_a.receipts.values()], [1, 2])
        self.assertEqual([r.revision for _, r in board_b.receipts.values()], [1, 2])
        self.assertEqual(board_a.elements["A"], (2, 12))
        self.assertEqual(board_b.elements, {"A": (1, 21), "B": (1, 22), "C": (0, 0)})


if __name__ == "__main__":
    unittest.main()
