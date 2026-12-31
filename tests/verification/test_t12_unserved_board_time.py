"""Synthetic coverage for per-board unserved intervals (GB-T12.04.01.T1)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_unserved_board_time import (
    BoardKey,
    BoardObservation,
    summarize_unserved_time,
)


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def row(guild, board, offered, started, completed, outcome):
    return BoardObservation(
        BoardKey(guild, board),
        Observation(at(offered), at(started) if started is not None else None,
                    at(completed) if completed is not None else None, outcome),
    )


def summarize(rows, boards, *, end=12, warmup=0):
    return summarize_unserved_time(
        rows, boards=boards, run_started_at=at(0), warmup_ended_at=at(warmup), run_ended_at=at(end)
    )


class UnservedBoardTimeTests(unittest.TestCase):
    def test_global_successes_do_not_hide_one_starved_board(self):
        rows = [row(0, 0, 1, 1, 2, "success"), row(0, 1, 1, 1, None, None)]
        result = summarize(rows, [BoardKey(0, 0), BoardKey(0, 1)], end=10)
        boards = result["boards"]
        self.assertEqual(boards[0]["successful_completions"], 1)
        self.assertEqual(boards[0]["unserved_seconds"], 1.0)
        self.assertEqual(boards[1]["unserved_seconds"], 9.0)
        self.assertEqual(boards[1]["intervals"], [{
            "start_seconds": 1.0, "end_seconds": 10.0, "duration_seconds": 9.0,
            "end_reason": "cutoff", "failed_completions": 0,
        }])
        self.assertTrue(boards[1]["unfinished_at_cutoff"])

    def test_failures_continue_gap_until_success_or_demand_drains(self):
        rows = [row(0, 0, 1, 1, 3, "timeout"), row(0, 0, 2, 2, 5, "success"),
                row(0, 0, 6, 6, 8, "loss")]
        board = summarize(rows, [BoardKey(0, 0)], end=10)["boards"][0]
        self.assertEqual(board["failed_completions"], 2)
        self.assertEqual(board["successful_completions"], 1)
        self.assertEqual(board["intervals"], [
            {"start_seconds": 1.0, "end_seconds": 5.0, "duration_seconds": 4.0,
             "end_reason": "success", "failed_completions": 1},
            {"start_seconds": 6.0, "end_seconds": 8.0, "duration_seconds": 2.0,
             "end_reason": "demand_drained", "failed_completions": 1},
        ])
        self.assertEqual(board["idle_seconds"], 4.0)

    def test_simultaneous_starts_and_finishes_have_deterministic_zero_gap(self):
        rows = [row(0, 0, 1, 1, 4, "success"), row(0, 0, 4, 4, 7, "success")]
        board = summarize(rows, [BoardKey(0, 0)], end=8)["boards"][0]
        self.assertEqual(board["intervals"], [
            {"start_seconds": 1.0, "end_seconds": 4.0, "duration_seconds": 3.0,
             "end_reason": "success", "failed_completions": 0},
            {"start_seconds": 4.0, "end_seconds": 7.0, "duration_seconds": 3.0,
             "end_reason": "success", "failed_completions": 0},
        ])
        self.assertEqual(board["idle_seconds"], 2.0)

    def test_warmup_demand_carries_into_steady_window(self):
        rows = [row(0, 0, 1, 1, 8, "success"), row(0, 0, 4, 4, 9, "timeout")]
        board = summarize(rows, [BoardKey(0, 0)], end=10, warmup=3)["boards"][0]
        self.assertEqual(board["intervals"], [
            {"start_seconds": 0.0, "end_seconds": 5.0, "duration_seconds": 5.0,
             "end_reason": "success", "failed_completions": 0},
            {"start_seconds": 5.0, "end_seconds": 6.0, "duration_seconds": 1.0,
             "end_reason": "demand_drained", "failed_completions": 1},
        ])
        self.assertEqual(board["carryover_at_start"], 1)
        self.assertEqual(board["idle_seconds"], 1.0)

    def test_board_indices_are_scoped_by_guild(self):
        rows = [row(0, 7, 1, 1, 3, "success"), row(1, 7, 1, 1, None, None)]
        result = summarize(rows, [BoardKey(1, 7), BoardKey(0, 7)], end=5)
        self.assertEqual([item["identity"] for item in result["boards"]], [[0, 7], [1, 7]])
        self.assertEqual([item["unserved_seconds"] for item in result["boards"]], [2.0, 4.0])

    def test_independent_small_timeline_simulation(self):
        rows = [row(0, 0, 1, 1, 4, "timeout"), row(0, 0, 2, 2, 6, "success"),
                row(0, 0, 7, 7, None, None)]
        board = summarize(rows, [BoardKey(0, 0)], end=9)["boards"][0]
        demand = 0
        failed = 0
        active_start = None
        expected = []
        for second in range(9):
            if second in (1, 2, 7):
                demand += 1
                if demand == 1:
                    active_start = second
            if second in (4, 6):
                demand -= 1
                if second == 4:
                    failed += 1
                if second == 6 and active_start is not None:
                    expected.append((active_start, second, "success", failed))
                    active_start, failed = None, 0
        expected.append((active_start, 9, "cutoff", failed))
        actual = [(item["start_seconds"], item["end_seconds"], item["end_reason"],
                   item["failed_completions"]) for item in board["intervals"]]
        self.assertEqual(actual, [(float(a), float(b), reason, failures)
                                  for a, b, reason, failures in expected])

    def test_permutation_invariance(self):
        rows = [row(0, 1, 1, 1, 4, "timeout"), row(0, 0, 2, 2, 3, "success"),
                row(0, 1, 2, 2, 6, "success")]
        expected = summarize(rows, [BoardKey(0, 1), BoardKey(0, 0)], end=8)
        for permutation in (rows[::-1], [rows[1], rows[0], rows[2]]):
            self.assertEqual(summarize(permutation, [BoardKey(0, 0), BoardKey(0, 1)], end=8), expected)

    def test_idle_board_and_zero_length_cutoff_are_distinguished(self):
        idle = summarize([], [BoardKey(0, 0)], end=5)["boards"][0]
        self.assertEqual(idle["idle_seconds"], 5.0)
        self.assertFalse(idle["unfinished_at_cutoff"])
        pending = summarize([row(0, 0, 0, 0, None, None)], [BoardKey(0, 0)], end=0)["boards"][0]
        self.assertEqual(pending["intervals"], [])
        self.assertTrue(pending["unfinished_at_cutoff"])

    def test_invalid_records_and_bounds_are_rejected_without_payload_diagnostics(self):
        with self.assertRaisesRegex(ValueError, "record 0 must be"):
            summarize([object()], [BoardKey(0, 0)])
        with self.assertRaisesRegex(ValueError, "identity is not registered"):
            summarize([row(0, 1, 1, 1, None, None)], [BoardKey(0, 0)])
        with self.assertRaisesRegex(ValueError, "duplicate board identity"):
            summarize([], [BoardKey(0, 0), BoardKey(0, 0)])
        with self.assertRaisesRegex(ValueError, "board identities are bounded"):
            summarize([], [BoardKey(i, 0) for i in range(4097)])
        with self.assertRaisesRegex(ValueError, "record 0") as error:
            summarize([row(0, 0, 2, 1, 3, "success")], [BoardKey(0, 0)])
        self.assertNotIn("2026", str(error.exception))


if __name__ == "__main__":
    unittest.main()
