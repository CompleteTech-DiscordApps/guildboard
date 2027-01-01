"""Synthetic offline examples for the GB-T11 queue recovery observer."""

import unittest
from dataclasses import replace

from scripts.verification.t11_queue_recovery_windows import (
    QueueWindowV1,
    evaluate_t11_queue_recovery_v1,
)


NOW = 5_000_000


def window(index=0, **changes):
    start = 2_500_000 + index * 300_000
    base = QueueWindowV1(
        schema_version=1,
        queue_class="interactive",
        profile="pilot-a",
        start_utc_ms=start,
        end_utc_ms=start + 300_000,
        observed_at_utc_ms=start + 300_000,
        complete=True,
        depth=4,
        rejection_counter="rejected-admissions",
        counter_epoch="run-a",
        rejection_start=0,
        rejection_end=0,
    )
    return replace(base, **changes)


def evaluate(*rows, **changes):
    options = dict(
        recovery_depth=4,
        capacity=8,
        required_consecutive_windows=2,
        now_utc_ms=NOW,
        freshness_ms=2_400_000,
    )
    options.update(changes)
    return evaluate_t11_queue_recovery_v1(rows, **options)


class QueueRecoveryWindowTests(unittest.TestCase):
    def test_depth_equal_to_recovery_level_qualifies(self):
        result, = evaluate(window(0), window(1))
        self.assertEqual(result.qualifying_streak, 2)
        self.assertTrue(result.recovered)
        self.assertEqual(result.unresolved_reasons, ())

    def test_low_depth_with_saturation_rejections_does_not_recover(self):
        first = window(0, rejection_end=11)
        result, = evaluate(first, window(1, rejection_start=11, rejection_end=11))
        self.assertEqual(result.qualifying_streak, 1)
        self.assertFalse(result.recovered)
        self.assertEqual(result.unresolved_reasons,
                         ("saturation_rejections", "insufficient_consecutive_windows"))
        rejected, = evaluate(first)
        self.assertEqual(rejected.qualifying_streak, 0)
        self.assertEqual(rejected.unresolved_reasons,
                         ("saturation_rejections", "insufficient_consecutive_windows"))

    def test_counter_increase_at_adjacent_window_boundary_breaks_streak(self):
        first = window(0, rejection_start=10, rejection_end=10)
        second = window(1, rejection_start=15, rejection_end=15)
        result, = evaluate(first, second)
        self.assertEqual(result.qualifying_streak, 0)
        self.assertFalse(result.recovered)
        self.assertEqual(result.unresolved_reasons,
                         ("saturation_rejections", "insufficient_consecutive_windows"))

    def test_counter_decrease_at_adjacent_window_boundary_breaks_streak(self):
        first = window(0, rejection_start=10, rejection_end=10)
        second = window(1, rejection_start=0, rejection_end=0)
        result, = evaluate(first, second)
        self.assertEqual(result.qualifying_streak, 0)
        self.assertFalse(result.recovered)
        self.assertEqual(result.unresolved_reasons,
                         ("counter_reset", "insufficient_consecutive_windows"))
    def test_repeated_identical_window_counts_only_once(self):
        self.assertEqual(evaluate(window(0), window(0))[0].qualifying_streak, 1)
        with self.assertRaisesRegex(ValueError, "conflicting"):
            evaluate(window(0), window(0, depth=3))

    def test_lost_coverage_breaks_streak_then_clean_windows_recover(self):
        partial, = evaluate(window(0), window(1, complete=False), window(2))
        self.assertEqual(partial.qualifying_streak, 1)
        self.assertFalse(partial.recovered)
        self.assertIn("coverage_incomplete", partial.unresolved_reasons)
        self.assertTrue(evaluate(
            window(0), window(1, complete=False), window(2), window(3)
        )[0].recovered)

    def test_counter_restart_breaks_streak_and_later_clean_windows_recover(self):
        partial, = evaluate(
            window(0), window(1, counter_epoch="run-b", rejection_start=0,
                              rejection_end=0),
            window(2, counter_epoch="run-b", rejection_start=0, rejection_end=0),
        )
        self.assertEqual(partial.qualifying_streak, 1)
        self.assertIn("counter_restarted", partial.unresolved_reasons)
        self.assertTrue(evaluate(
            window(0), window(1, counter_epoch="run-b", rejection_start=0,
                              rejection_end=0),
            window(2, counter_epoch="run-b", rejection_start=0, rejection_end=0),
            window(3, counter_epoch="run-b", rejection_start=0, rejection_end=0),
        )[0].recovered)

    def test_gaps_and_profile_changes_do_not_bridge_streaks(self):
        partial, = evaluate(
            window(0), window(2), window(3, profile="pilot-b"),
            window(4, profile="pilot-b"),
        )
        self.assertEqual(partial.qualifying_streak, 1)
        self.assertIn("window_gap", partial.unresolved_reasons)
        self.assertIn("profile_changed", partial.unresolved_reasons)
        self.assertTrue(evaluate(
            window(0), window(2), window(3, profile="pilot-b"),
            window(4, profile="pilot-b"), window(5, profile="pilot-b"),
        )[0].recovered)

    def test_queue_classes_are_independent_and_stale_evidence_is_rejected(self):
        stale = window(-1, queue_class="bulk", rejection_start=0, rejection_end=0)
        clean_bulk = window(0, queue_class="bulk", rejection_start=0, rejection_end=0)
        results = evaluate(window(0), stale, clean_bulk)
        bulk, interactive = results
        self.assertEqual(interactive.queue_class, "interactive")
        self.assertEqual(interactive.qualifying_streak, 1)
        self.assertEqual(bulk.queue_class, "bulk")
        self.assertEqual(bulk.qualifying_streak, 1)
        self.assertIn("stale_evidence", bulk.unresolved_reasons)

    def test_invalid_configuration_and_versions_are_rejected(self):
        for changes in (
            {"recovery_depth": 9}, {"capacity": 0},
            {"required_consecutive_windows": True}, {"freshness_ms": 0},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                evaluate(window(0), **changes)
        with self.assertRaisesRegex(ValueError, "version"):
            evaluate(window(schema_version=2))
        with self.assertRaisesRegex(ValueError, "time"):
            evaluate(window(end_utc_ms=0))


if __name__ == "__main__":
    unittest.main()
