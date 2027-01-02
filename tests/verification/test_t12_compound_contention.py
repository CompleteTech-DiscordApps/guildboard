"""Synthetic per-attempt contention checks for GB-T12.03.01.T1."""

import random
import unittest
from copy import deepcopy
from itertools import permutations
from unittest.mock import patch

from scripts.verification.t12_compound_contention import summarize_compound_contention


def attempt(name, editor, start, end, *targets, board="b"):
    return {
        "board_id": board, "attempt_id": name, "editor_id": editor,
        "start_ns": start, "end_ns": end, "target_ids": list(targets),
    }


def tick_oracle(rows):
    """Check each tick directly against other editors' active attempts."""
    measured = [row for row in rows if row.get("end_ns") is not None]
    expected = {}
    for row in measured:
        targets = set(row["target_ids"])
        full = partial = 0
        for tick in range(row["start_ns"], row["end_ns"]):
            others = {
                target
                for other in measured
                if other["board_id"] == row["board_id"]
                and other["editor_id"] != row["editor_id"]
                and other["start_ns"] <= tick < other["end_ns"]
                for target in other["target_ids"]
            }
            if targets <= others:
                full += 1
            elif targets & others:
                partial += 1
        expected[row["board_id"], row["attempt_id"]] = (full + partial, full, partial)
    return expected


def durations(report):
    return {
        (row["board_id"], row["attempt_id"]): (
            row["any_contested_ns"], row["all_contested_ns"], row["partial_contested_ns"]
        )
        for row in report["attempts"]
    }


class CompoundContentionTests(unittest.TestCase):
    def test_staggered_targets_share_elapsed_time_and_can_have_different_rivals(self):
        rows = [
            attempt("c", "third", 4, 9, "y"),
            attempt("a", "first", 0, 10, "x", "y", "x"),
            attempt("b", "second", 1, 6, "x"),
        ]
        report = summarize_compound_contention(rows)
        self.assertEqual(report["attempts"][0], {
            "board_id": "b", "attempt_id": "a", "target_count": 2,
            "duration_ns": 10, "any_contested_ns": 8,
            "all_contested_ns": 2, "partial_contested_ns": 6,
        })
        self.assertEqual(durations(report), {
            ("b", "a"): (8, 2, 6), ("b", "b"): (5, 5, 0), ("b", "c"): (5, 5, 0),
        })
        self.assertEqual(report["competing_attempt_count"], 3)

    def test_simultaneous_conflicts_and_repeated_targets_count_once(self):
        rows = [
            attempt("a", "first", 2, 9, "x", "x", "y", "z"),
            attempt("b", "second", 2, 9, "x", "y", "z", "z"),
            attempt("c", "third", 2, 9, "y", "y"),
        ]
        self.assertEqual(durations(summarize_compound_contention(rows)), {
            ("b", name): (7, 7, 0) for name in "abc"
        })

    def test_same_editor_is_one_writer_until_its_last_attempt_ends(self):
        rows = [
            attempt("a", "first", 0, 10, "x", "y"),
            attempt("b", "first", 3, 12, "x"),
            attempt("c", "second", 5, 11, "x"),
        ]
        self.assertEqual(durations(summarize_compound_contention(rows[:2])), {
            ("b", "a"): (0, 0, 0), ("b", "b"): (0, 0, 0),
        })
        self.assertEqual(durations(summarize_compound_contention(rows)), {
            ("b", "a"): (5, 0, 5), ("b", "b"): (6, 6, 0), ("b", "c"): (6, 6, 0),
        })

    def test_touching_endpoints_zero_length_and_target_handoff(self):
        rows = [
            attempt("a", "first", 0, 9, "x", "y"),
            attempt("b", "second", 0, 5, "x"),
            attempt("c", "third", 5, 9, "y"),
            attempt("d", "fourth", 5, 5, "x", "y"),
            attempt("e", "fifth", 9, 12, "x", "y"),
        ]
        report = summarize_compound_contention(rows)
        self.assertEqual(report["measured_attempt_count"], 5)
        self.assertEqual(durations(report), {
            ("b", "a"): (9, 0, 9), ("b", "b"): (5, 5, 0), ("b", "c"): (4, 4, 0),
            ("b", "d"): (0, 0, 0), ("b", "e"): (0, 0, 0),
        })

    def test_contested_target_already_active_at_compound_start(self):
        rows = [
            attempt("a", "first", 0, 12, "x"),
            attempt("b", "second", 1, 10, "x"),
            attempt("c", "first", 3, 8, "x", "y"),
            attempt("d", "third", 5, 7, "y"),
        ]
        self.assertEqual(durations(summarize_compound_contention(rows))[("b", "c")],
                         (5, 2, 3))

    def test_boards_with_reused_ids_and_unfinished_attempts_are_isolated(self):
        missing = attempt("missing", "other", 0, 9, "x")
        del missing["end_ns"]
        rows = (
            attempt("same", "first", 1, 8, "x", "y", board="z"),
            attempt("same", "second", 2, 7, "y", "x"),
            attempt("open", "third", 2, None, "x", "y"),
            missing,
        )
        report = summarize_compound_contention(rows)
        self.assertEqual(report["attempt_count"], 4)
        self.assertEqual(report["incomplete_attempt_count"], 2)
        self.assertEqual(report["measured_attempt_count"], 2)
        self.assertEqual(report["competing_attempt_count"], 0)
        self.assertEqual([row["board_id"] for row in report["attempts"]], ["b", "z"])
        self.assertEqual(durations(report), {
            ("b", "same"): (0, 0, 0), ("z", "same"): (0, 0, 0),
        })

    def test_empty_and_all_unfinished_schedules(self):
        for rows in ([], [attempt("a", "first", 1, None, "x")]):
            self.assertEqual(summarize_compound_contention(rows), {
                "attempt_count": len(rows), "measured_attempt_count": 0,
                "incomplete_attempt_count": len(rows), "competing_attempt_count": 0,
                "attempts": [],
            })

    def test_input_and_target_order_do_not_affect_report_or_mutate_rows(self):
        rows = [
            attempt("d", "first", 1, 5, "y", "x", "y"),
            attempt("c", "second", 0, 3, "y"),
            attempt("b", "third", 3, 6, "x", "y"),
            attempt("a", "second", 3, 7, "x", board="a"),
        ]
        before = deepcopy(rows)
        expected = summarize_compound_contention(rows)
        self.assertEqual(rows, before)
        for row in rows:
            row["target_ids"] = tuple(reversed(row["target_ids"]))
        for order in permutations(rows):
            self.assertEqual(summarize_compound_contention(order), expected)

    def test_invalid_rows_are_rejected_even_if_unfinished(self):
        valid = attempt("a", "e", 1, 5, "x")
        for field, value in (
            ("board_id", ""), ("attempt_id", " "), ("editor_id", 1),
            ("start_ns", True), ("start_ns", -1), ("start_ns", 1.0),
            ("end_ns", False), ("end_ns", 0), ("end_ns", 2.5),
            ("target_ids", []), ("target_ids", "x"), ("target_ids", ["x", " "]),
            ("target_ids", [None]),
        ):
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                summarize_compound_contention([valid | {field: value}])
        for rows in (None, {}, iter([valid]), [None], [valid | {"end_ns": None, "target_ids": []}]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                summarize_compound_contention(rows)
        with self.assertRaisesRegex(ValueError, "duplicate attempt identity"):
            summarize_compound_contention([valid | {"end_ns": None}, valid])

    def test_attempt_limit_is_shared_with_target_summary(self):
        with patch("scripts.verification.t12_contention_overlap.MAX_ATTEMPTS", 1):
            with self.assertRaisesRegex(ValueError, "invalid attempts"):
                summarize_compound_contention([
                    attempt("a", "e", 0, 1, "x"), attempt("b", "e", 1, None, "y"),
                ])

    def test_membership_limit_precedes_expansion_and_includes_repeats_and_open_rows(self):
        rows = [attempt("a", "one", 0, 2, "x", "x"), attempt("b", "two", 1, None, "z")]
        with patch("scripts.verification.t12_compound_contention.MAX_TARGET_MEMBERSHIPS", 3):
            self.assertEqual(summarize_compound_contention(rows)["attempts"][0]["target_count"], 1)
            for extra in ("x", "new"):
                over = rows + [attempt("c", "third", 0, 1, extra)]
                before = deepcopy(over)
                with self.assertRaisesRegex(ValueError, "target memberships"):
                    summarize_compound_contention(over)
                self.assertEqual(over, before)
            with self.assertRaisesRegex(ValueError, "target memberships"):
                summarize_compound_contention([attempt("a", "e", 0, 1, None, "y", "z", "w")])

    def test_shared_intermittent_target_with_distinct_quiet_targets(self):
        count = 1024
        rows = [attempt(f"a{i}", "one", 0, 2 * count, "x", f"quiet{i}") for i in range(count)]
        rows += [attempt(f"b{i}", "two", 2 * i, 2 * i + 1, "x") for i in range(count)]
        actual = durations(summarize_compound_contention(rows))
        for i in range(count):
            self.assertEqual(actual["b", f"a{i}"], (count, 0, count))
            self.assertEqual(actual["b", f"b{i}"], (1, 1, 0))

    def test_dense_writers_and_large_timestamps_preserve_exact_elapsed_time(self):
        start = 10**20
        rows = [attempt(str(i), str(i), start, start + 7, "x", "y") for i in range(2048)]
        report = summarize_compound_contention(rows)
        self.assertEqual(report["competing_attempt_count"], len(rows))
        self.assertEqual(set(durations(report).values()), {(7, 7, 0)})

    def test_matches_per_tick_oracle_on_small_schedules(self):
        rng = random.Random(71503)
        for case in range(250):
            rows = []
            for index in range(rng.randrange(13)):
                start = rng.randrange(10)
                end = None if rng.randrange(6) == 0 else rng.randrange(start, 13)
                targets = rng.choices("wxyz", k=rng.randint(1, 5))
                rows.append(attempt(str(index), rng.choice("ABC"), start, end, *targets,
                                    board=rng.choice(("b", "c"))))
            with self.subTest(case=case):
                expected = tick_oracle(rows)
                report = summarize_compound_contention(rows)
                self.assertEqual(durations(report), expected)
                self.assertEqual(len(report["attempts"]), len(expected))
                self.assertEqual(report["competing_attempt_count"],
                                 sum(any_ns > 0 for any_ns, _, _ in expected.values()))
                rng.shuffle(rows)
                self.assertEqual(summarize_compound_contention(rows), report)


if __name__ == "__main__":
    unittest.main()
