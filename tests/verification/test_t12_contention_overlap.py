"""Focused synthetic overlap accounting for GB-T12 contention trials."""

import random
import unittest

from scripts.verification.t12_contention_overlap import summarize_contention


def attempt(board, attempt_id, editor, start, end, *targets):
    return {
        "board_id": board,
        "attempt_id": attempt_id,
        "editor_id": editor,
        "start_ns": start,
        "end_ns": end,
        "target_ids": list(targets),
    }


def target_row(result, board, target):
    return next(row for row in result["targets"]
                if row["board_id"] == board and row["target_id"] == target)


class ContentionOverlapTests(unittest.TestCase):
    def test_back_to_back_intervals_do_not_compete(self):
        result = summarize_contention([
            attempt("b", "a", "e1", 0, 10, "x"),
            attempt("b", "b", "e2", 10, 20, "x"),
        ])
        row = target_row(result, "b", "x")
        self.assertEqual(row["peak_writers"], 1)
        self.assertEqual(row["competing_ns"], 0)

    def test_tied_starts_measure_distinct_writers_and_competing_time(self):
        result = summarize_contention([
            attempt("b", "a", "e1", 5, 15, "x"),
            attempt("b", "c", "e2", 5, 10, "x"),
        ])
        self.assertEqual(target_row(result, "b", "x"), {
            "board_id": "b", "target_id": "x", "peak_writers": 2,
            "writer_ns": 15, "competing_ns": 5,
        })

    def test_two_overlapping_attempts_from_one_writer_count_once(self):
        result = summarize_contention([
            attempt("b", "a", "e1", 0, 10, "x"),
            attempt("b", "b", "e1", 2, 8, "x"),
        ])
        row = target_row(result, "b", "x")
        self.assertEqual(row["peak_writers"], 1)
        self.assertEqual(row["writer_ns"], 10)
        self.assertEqual(row["competing_ns"], 0)

    def test_compound_counts_each_unique_target_once(self):
        result = summarize_contention([
            attempt("b", "a", "e1", 0, 10, "x", "x", "y"),
            attempt("b", "z", "e2", 2, 5, "x"),
        ])
        self.assertEqual(result["target_count"], 2)
        self.assertEqual(target_row(result, "b", "x")["competing_ns"], 3)
        self.assertEqual(target_row(result, "b", "y")["competing_ns"], 0)

    def test_boards_are_isolated_and_attempt_ids_can_be_reused_across_boards(self):
        result = summarize_contention([
            attempt("b1", "same", "e1", 0, 10, "x"),
            attempt("b2", "same", "e2", 0, 10, "x"),
        ])
        self.assertEqual(result["target_count"], 2)
        self.assertEqual(result["competing_target_count"], 0)

    def test_missing_end_is_separate_and_does_not_create_overlap(self):
        result = summarize_contention([
            attempt("b", "open", "e1", 0, None, "x"),
            attempt("b", "closed", "e2", 5, 9, "x"),
        ])
        self.assertEqual(result["incomplete_attempt_count"], 1)
        self.assertEqual(result["measured_attempt_count"], 1)
        self.assertEqual(result["targets"], [{
            "board_id": "b", "target_id": "x", "peak_writers": 1,
            "writer_ns": 4, "competing_ns": 0,
        }])

    def test_duplicate_attempt_identity_is_rejected_within_board(self):
        rows = [attempt("b", "same", "e1", 0, 1, "x"),
                attempt("b", "same", "e2", 2, 3, "x")]
        with self.assertRaisesRegex(ValueError, "duplicate attempt identity"):
            summarize_contention(rows)

    def test_invalid_intervals_and_targets_are_rejected(self):
        for row in (
            attempt("b", "a", "e", 2, 1, "x"),
            attempt("b", "a", "e", True, 2, "x"),
            attempt("b", "a", "e", 0, 2, ""),
            attempt("b", "a", "e", 0, 2),
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                summarize_contention([row])

    def test_matches_independent_integer_time_grid_oracle(self):
        rng = random.Random(71204)
        for case in range(80):
            rows = []
            for index in range(rng.randint(1, 8)):
                start = rng.randrange(0, 9)
                end = rng.randrange(start, 11)
                board = f"b{rng.randrange(2)}"
                editor = f"e{rng.randrange(3)}"
                targets = tuple(f"t{rng.randrange(3)}" for _ in range(rng.randrange(1, 4)))
                rows.append(attempt(board, f"{case}-{index}", editor, start, end, *targets))
            result = summarize_contention(rows)
            expected = {}
            for board in ("b0", "b1"):
                for target in ("t0", "t1", "t2"):
                    per_tick = []
                    for tick in range(10):
                        active = {row["editor_id"] for row in rows
                                  if row["board_id"] == board and target in row["target_ids"]
                                  and row["end_ns"] is not None
                                  and row["start_ns"] <= tick < row["end_ns"]}
                        if active:
                            per_tick.append(len(active))
                    if per_tick:
                        expected[(board, target)] = (
                            max(per_tick), sum(per_tick), sum(count >= 2 for count in per_tick)
                        )
            actual = {(row["board_id"], row["target_id"]):
                      (row["peak_writers"], row["writer_ns"], row["competing_ns"])
                      for row in result["targets"]}
            self.assertEqual(actual, expected)


if __name__ == "__main__":
    unittest.main()
