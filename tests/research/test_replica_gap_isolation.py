"""Synthetic bounded-replay schedules against the collaboration research fixture.

These tests exercise the finite scalar model only. They do not establish live
client, transport, persistence, snapshot, or Discord integration behavior.
"""
from copy import deepcopy
import importlib.util
from pathlib import Path
import sys
import unittest


model_path = (Path(__file__).resolve().parents[2]
              / "research-fixtures/collaboration/model.py")
spec = importlib.util.spec_from_file_location("replica_gap_model", model_path)
model = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = model
spec.loader.exec_module(model)

Board, Change, Command, Context, Replica = (
    model.Board, model.Change, model.Command, model.Context, model.Replica
)


def build_board(operations):
    board = Board()
    for operation, changes in operations:
        command = Command(operation, tuple(Change(*change) for change in changes))
        outcome, _receipt = board.submit(Context(), command)
        if outcome != "ACCEPTED":
            raise AssertionError(f"synthetic operation {operation} was {outcome}")
    return board, deepcopy(board.events)


class ReplicaGapIsolationTest(unittest.TestCase):
    def test_overflow_is_atomic_while_peer_drains_same_history(self):
        board, events = build_board([
            ("a-1", [("A", 0, 10)]),
            ("b-1", [("B", 0, 20)]),
            ("c-1", [("C", 0, 30)]),
            ("a-2", [("A", 1, 40)]),
            ("b-2", [("B", 1, 50)]),
        ])
        stalled, draining = Replica(), Replica()

        for event in events[1:4]:
            self.assertEqual(stalled.deliver(event), "GAP")
        stalled_before_overflow = deepcopy(stalled.__dict__)
        self.assertEqual(stalled.deliver(events[4]), "SNAPSHOT_REQUIRED")
        self.assertEqual(stalled.__dict__, stalled_before_overflow)

        for event in events:
            self.assertIn(draining.deliver(event), ("APPLIED", "GAP"))
        self.assertEqual(draining.revision, board.revision)
        self.assertEqual(draining.elements, board.elements)
        self.assertEqual(draining.pending, {})
        self.assertEqual(stalled.revision, 0)
        self.assertEqual(stalled.elements, {"A": (0, 0), "B": (0, 0), "C": (0, 0)})

    def test_withheld_deletion_keeps_overflow_event_out_of_stalled_replica(self):
        board, events = build_board([
            ("a-create", [("A", 0, 10)]),
            ("a-delete", [("A", 1, None)]),
            ("b-create", [("B", 0, 20)]),
            ("c-create", [("C", 0, 30)]),
            ("b-update", [("B", 1, 50)]),
            ("c-update", [("C", 1, 60)]),
        ])
        stalled, draining = Replica(), Replica()

        # Revision 2 is the missing deletion; later revisions fill the bounded
        # reorder buffer before revision 6 arrives.
        for index in (2, 3, 4):
            self.assertEqual(stalled.deliver(events[index]), "GAP")
        before_overflow = deepcopy(stalled.__dict__)
        self.assertEqual(stalled.deliver(events[5]), "SNAPSHOT_REQUIRED")
        self.assertEqual(stalled.__dict__, before_overflow)

        for event in events:
            self.assertIn(draining.deliver(event), ("APPLIED", "GAP"))
        self.assertEqual(draining.revision, board.revision)
        self.assertEqual(draining.elements, board.elements)
        self.assertEqual(draining.elements["A"], (2, None))
        self.assertEqual(stalled.elements["A"], (0, 0))

    def test_buffered_compound_and_overflow_leave_both_elements_untouched(self):
        board, events = build_board([
            ("a-create", [("A", 0, 10)]),
            ("compound-ab", [("A", 1, 20), ("B", 0, 30)]),
            ("c-create", [("C", 0, 40)]),
            ("a-update", [("A", 2, 50)]),
            ("b-update", [("B", 1, 60)]),
            ("compound-ac", [("A", 3, 70), ("C", 1, 80)]),
        ])
        stalled, draining = Replica(), Replica()

        for event in events[1:4]:
            self.assertEqual(stalled.deliver(event), "GAP")
        buffered_compound = deepcopy(stalled.pending[2])
        before_overflow = deepcopy(stalled.__dict__)
        self.assertEqual(stalled.deliver(events[4]), "SNAPSHOT_REQUIRED")
        self.assertEqual(stalled.__dict__, before_overflow)
        self.assertEqual(stalled.pending[2], buffered_compound)
        self.assertEqual(stalled.elements["A"], (0, 0))
        self.assertEqual(stalled.elements["B"], (0, 0))

        for event in events:
            self.assertIn(draining.deliver(event), ("APPLIED", "GAP"))
        self.assertEqual(draining.revision, board.revision)
        self.assertEqual(draining.elements, board.elements)
        self.assertEqual(draining.pending, {})

    def test_caller_event_mutation_does_not_change_buffered_or_applied_state(self):
        replica = Replica()
        first = {"lineage": replica.lineage, "revision": 1,
                 "changes": {"A": (1, 10)}}
        second = {"lineage": replica.lineage, "revision": 2,
                  "changes": {"A": (2, 20), "B": (1, 30)}}

        self.assertEqual(replica.deliver(second), "GAP")
        second["changes"]["A"] = (99, 99)
        second["changes"].clear()
        self.assertEqual(replica.pending[2]["changes"], {"A": (2, 20), "B": (1, 30)})

        self.assertEqual(replica.deliver(first), "APPLIED")
        first["changes"]["A"] = (88, 88)
        first["changes"].clear()
        self.assertEqual(replica.revision, 2)
        self.assertEqual(replica.elements["A"], (2, 20))
        self.assertEqual(replica.elements["B"], (1, 30))


if __name__ == "__main__":
    unittest.main()
