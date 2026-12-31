"""Focused checks for synthetic retry delay and attempt-time accounting."""

import unittest

from scripts.verification.t12_retry_delay_cost import (
    Attempt,
    Command,
    measure_retry_delay_cost,
)


def command(board="board-a", command_id="cmd", offered=0):
    return Command(board, command_id, offered)


def attempt(number, start, end, succeeded=False, *, board="board-a", command_id="cmd"):
    return Attempt(board, command_id, number, start, end, succeeded)


class RetryDelayCostTests(unittest.TestCase):
    def test_immediate_success_has_zero_wait_and_exact_reconciliation(self):
        result = measure_retry_delay_cost(
            [command(offered=10)], [attempt(1, 10, 18, True)], cutoff_ns=40
        )
        row = result["commands"][0]
        self.assertEqual(row["first_dispatch_wait_ns"], 0)
        self.assertEqual(row["running_attempts_ns"], 8)
        self.assertEqual(row["retry_wait_ns"], 0)
        self.assertEqual(row["late_work_ns"], 0)
        self.assertEqual(row["accounted_until_ns"], 18)
        self.assertEqual(row["reconciled_ns"], 8)

    def test_timeout_backoff_and_success_reconcile_components(self):
        result = measure_retry_delay_cost(
            [command(offered=2)],
            [attempt(1, 5, 12), attempt(2, 17, 21, True)],
            cutoff_ns=40,
        )
        row = result["commands"][0]
        self.assertEqual(row["first_dispatch_wait_ns"], 3)
        self.assertEqual(row["running_attempts_ns"], 11)
        self.assertEqual(row["retry_wait_ns"], 5)
        self.assertEqual(row["retry_attempt_count"], 1)
        self.assertEqual(row["late_work_ns"], 0)
        self.assertEqual(row["reconciled_ns"], 19)
        self.assertEqual(result["totals"]["reconciled_ns"], 19)

    def test_overlapping_retries_are_swept_without_double_counting(self):
        result = measure_retry_delay_cost(
            [command(offered=0)],
            [attempt(1, 0, 10), attempt(2, 6, 14), attempt(3, 16, 20, True)],
            cutoff_ns=30,
        )
        row = result["commands"][0]
        self.assertEqual(row["running_attempts_ns"], 18)
        self.assertEqual(row["retry_wait_ns"], 2)
        self.assertEqual(row["retry_attempt_count"], 2)
        self.assertEqual(row["reconciled_ns"], 20)

    def test_losing_attempt_work_after_success_is_separate(self):
        result = measure_retry_delay_cost(
            [command(offered=0)],
            [attempt(1, 0, 25), attempt(2, 5, 20, True)],
            cutoff_ns=30,
        )
        row = result["commands"][0]
        self.assertEqual(row["success_at_ns"], 20)
        self.assertEqual(row["running_attempts_ns"], 20)
        self.assertEqual(row["late_work_ns"], 5)
        self.assertEqual(row["reconciled_ns"], 20)

    def test_unresolved_command_is_censored_at_cutoff(self):
        result = measure_retry_delay_cost(
            [command(offered=3)], [attempt(1, 8, None)], cutoff_ns=18
        )
        row = result["commands"][0]
        self.assertIsNone(row["success_at_ns"])
        self.assertTrue(row["censored"])
        self.assertEqual(row["first_dispatch_wait_ns"], 5)
        self.assertEqual(row["running_attempts_ns"], 10)
        self.assertEqual(row["retry_wait_ns"], 0)
        self.assertEqual(row["reconciled_ns"], 15)

    def test_reused_command_ids_are_scoped_by_board(self):
        result = measure_retry_delay_cost(
            [command("board-a", "same", 0), command("board-b", "same", 5)],
            [attempt(1, 1, 4, True, board="board-a", command_id="same"),
             attempt(1, 7, 11, True, board="board-b", command_id="same")],
            cutoff_ns=20,
        )
        self.assertEqual([row["board_id"] for row in result["commands"]],
                         ["board-a", "board-b"])
        self.assertEqual(result["totals"]["reconciled_ns"], 10)

    def test_input_permutations_produce_identical_output(self):
        commands = [command("board-b", "b", 4), command("board-a", "a", 0)]
        attempts = [attempt(1, 8, 10, True, board="board-b", command_id="b"),
                    attempt(1, 2, 5, True, board="board-a", command_id="a")]
        expected = measure_retry_delay_cost(commands, attempts, cutoff_ns=20)
        self.assertEqual(
            measure_retry_delay_cost(list(reversed(commands)), list(reversed(attempts)), cutoff_ns=20),
            expected,
        )

    def test_invalid_records_and_duplicate_identities_are_rejected(self):
        good = command()
        invalid_commands = [
            Command("", "cmd", 0), Command("board-a", " ", 0),
            Command("board-a", "cmd", -1), Command("board-a", "cmd", True),
        ]
        for bad in invalid_commands:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                measure_retry_delay_cost([bad], [], cutoff_ns=10)
        invalid_attempts = [
            Attempt("board-a", "cmd", 0, 0, 1, False),
            Attempt("board-a", "cmd", 1, 2, 1, False),
            Attempt("board-a", "cmd", 1, -1, 1, False),
            Attempt("board-a", "cmd", 1, 0, None, True),
        ]
        for bad in invalid_attempts:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                measure_retry_delay_cost([good], [bad], cutoff_ns=10)
        with self.assertRaises(ValueError):
            measure_retry_delay_cost([good, good], [], cutoff_ns=10)
        repeated = attempt(1, 0, 1)
        with self.assertRaises(ValueError):
            measure_retry_delay_cost([good], [repeated, repeated], cutoff_ns=10)

    def test_invalid_cutoff_and_unknown_attempt_are_rejected(self):
        for cutoff in (-1, True, 1.5):
            with self.subTest(cutoff=cutoff), self.assertRaises(ValueError):
                measure_retry_delay_cost([], [], cutoff_ns=cutoff)
        with self.assertRaises(ValueError):
            measure_retry_delay_cost([], [attempt(1, 0, 1)], cutoff_ns=10)


if __name__ == "__main__":
    unittest.main()
