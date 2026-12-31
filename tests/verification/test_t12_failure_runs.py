"""Focused synthetic offered-order streak tests for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_failure_runs import Offer, TerminalObservation, summarize_failure_runs


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def observed(editor, sequence, outcome, seconds):
    return TerminalObservation(editor, sequence, BASE + timedelta(seconds=seconds), outcome)


def offers(editor, count):
    return [Offer(editor, sequence) for sequence in range(count)]


class FailureRunsTests(unittest.TestCase):
    def test_reversed_completion_order_uses_offered_sequence(self):
        result = summarize_failure_runs(
            offers("a", 4),
            [observed("a", 3, "success", 1), observed("a", 2, "timeout", 2),
             observed("a", 1, "loss", 3), observed("a", 0, "conflict", 4)],
        )
        runs = result["editors"]["a"]["runs"]
        self.assertEqual(runs["failures"], {"runs": [3], "run_count": 1, "longest": 3})
        self.assertEqual(runs["conflict"]["runs"], [1])
        self.assertEqual(runs["success"]["runs"], [1])

    def test_equal_timestamps_keep_editor_sequence_order(self):
        result = summarize_failure_runs(
            offers("a", 4),
            [observed("a", 0, "timeout", 2), observed("a", 1, "loss", 2),
             observed("a", 2, "success", 2), observed("a", 3, "rejection", 2)],
        )
        self.assertEqual(result["editors"]["a"]["runs"]["failures"]["runs"], [2, 1])
        self.assertEqual(result["outcomes"]["timeout"], 1)
        self.assertEqual(result["outcomes"]["loss"], 1)
        self.assertEqual(result["outcomes"]["rejection"], 1)

    def test_interleaved_editors_do_not_join_runs_across_editor_boundaries(self):
        result = summarize_failure_runs(
            [Offer("a", 0), Offer("b", 0), Offer("a", 1), Offer("b", 1)],
            [observed("a", 0, "timeout", 1), observed("b", 0, "success", 1),
             observed("a", 1, "success", 2), observed("b", 1, "loss", 2)],
        )
        self.assertEqual(result["editors"]["a"]["runs"]["failures"]["longest"], 1)
        self.assertEqual(result["editors"]["b"]["runs"]["failures"]["longest"], 1)

    def test_missing_and_unresolved_observations_break_runs_including_window_edges(self):
        result = summarize_failure_runs(
            offers("a", 6),
            [observed("a", 1, "timeout", 1), observed("a", 2, "loss", 2),
             TerminalObservation("a", 3, BASE + timedelta(seconds=3), None),
             observed("a", 4, "conflict", 4)],
        )
        editor = result["editors"]["a"]
        self.assertEqual(editor["gaps"], {"missing": 2, "unresolved": 1})
        self.assertEqual(result["gaps"], {"missing": 2, "unresolved": 1})
        self.assertEqual(editor["runs"]["failures"]["runs"], [2, 1])

    def test_identical_totals_can_have_different_failure_streaks(self):
        def trace(pattern):
            return summarize_failure_runs(
                offers("a", len(pattern)),
                [observed("a", sequence, outcome, sequence) for sequence, outcome in enumerate(pattern)],
            )

        clustered = trace(["timeout", "loss", "conflict", "success", "success", "success"])
        scattered = trace(["timeout", "success", "loss", "success", "conflict", "success"])
        self.assertEqual(clustered["outcomes"], scattered["outcomes"])
        self.assertEqual(clustered["editors"]["a"]["runs"]["failures"]["longest"], 3)
        self.assertEqual(scattered["editors"]["a"]["runs"]["failures"]["longest"], 1)

    def test_outcome_runs_preserve_rejection_conflict_throttle_timeout_and_loss(self):
        outcomes = ["rejection", "rejection", "conflict", "throttle", "timeout", "loss"]
        result = summarize_failure_runs(
            offers("a", len(outcomes)),
            [observed("a", sequence, outcome, sequence) for sequence, outcome in enumerate(outcomes)],
        )
        editor = result["editors"]["a"]
        for outcome in outcomes:
            self.assertEqual(editor["outcomes"][outcome], outcomes.count(outcome))
            self.assertEqual(editor["runs"][outcome]["longest"], outcomes.count(outcome))
        self.assertEqual(editor["runs"]["failures"]["runs"], [6])

    def test_duplicate_or_unscoped_terminal_observations_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate terminal"):
            summarize_failure_runs(
                offers("a", 1), [observed("a", 0, "timeout", 1), observed("a", 0, "loss", 2)]
            )
        with self.assertRaisesRegex(ValueError, "unknown offer"):
            summarize_failure_runs(offers("a", 1), [observed("b", 0, "timeout", 1)])

    def test_duplicate_offers_and_invalid_outcomes_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate offered"):
            summarize_failure_runs([Offer("a", 0), Offer("a", 0)], [])
        with self.assertRaisesRegex(ValueError, "unknown outcome"):
            summarize_failure_runs(offers("a", 1), [observed("a", 0, "unknown", 1)])


if __name__ == "__main__":
    unittest.main()
