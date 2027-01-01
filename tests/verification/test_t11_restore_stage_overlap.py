import unittest

from scripts.verification.t11_restore_stage_overlap import (
    Interval,
    summarize,
)


CLOCK = "restore-trial-monotonic-1"


def stage(name, start, end, status="complete", clock=CLOCK):
    return Interval(name, start, end, clock, status)


class RestoreStageOverlapTests(unittest.TestCase):
    def test_parallel_database_and_assets_count_wall_once(self):
        result = summarize(0, 10, CLOCK, (
            stage("database", 0, 10),
            stage("assets", 0, 10),
        ))
        self.assertEqual(result.elapsed_ms, 10)
        self.assertEqual(result.accounted_ms, 10)
        self.assertEqual(result.overlap_ms, 10)
        self.assertEqual(result.unique_ms, {"assets": 0, "database": 0,
                                            "handoff": 0, "replay": 0,
                                            "verification": 0})
        self.assertEqual(result.stage_ms["database"], 10)
        self.assertEqual(result.stage_ms["assets"], 10)
        self.assertEqual(result.uncovered_ms, 0)

    def test_sequential_retries_are_summed_without_false_overlap(self):
        result = summarize(0, 12, CLOCK, (
            stage("database", 1, 4),
            stage("database", 5, 8),
        ))
        self.assertEqual(result.stage_ms["database"], 6)
        self.assertEqual(result.unique_ms["database"], 6)
        self.assertEqual(result.overlap_ms, 0)
        self.assertEqual(result.uncovered_intervals, ((0, 1), (4, 5), (8, 12)))
        self.assertEqual(result.uncovered_ms, 6)

    def test_nested_verification_and_handoff_are_partitioned_by_wall_time(self):
        result = summarize(0, 10, CLOCK, (
            stage("database", 0, 4),
            stage("verification", 2, 8),
            stage("handoff", 7, 10),
        ))
        self.assertEqual(result.accounted_ms, 10)
        self.assertEqual(result.overlap_ms, 3)
        self.assertEqual(result.unique_ms["database"], 2)
        self.assertEqual(result.unique_ms["verification"], 3)
        self.assertEqual(result.unique_ms["handoff"], 2)
        self.assertEqual(sum(result.unique_ms.values()) + result.overlap_ms,
                         result.accounted_ms)

    def test_missing_trial_finish_keeps_accounting_unknown(self):
        result = summarize(0, None, CLOCK, (
            stage("database", 1, 4),
            Interval("replay", 5, None, CLOCK, "interrupted"),
            Interval("assets", None, None, CLOCK, "unmeasured"),
        ))
        self.assertIsNone(result.elapsed_ms)
        self.assertEqual(result.accounted_ms, 3)
        self.assertEqual(result.uncovered_intervals, None)
        self.assertIsNone(result.uncovered_ms)
        self.assertEqual(result.incomplete_stages, ("assets", "replay"))
        self.assertEqual(result.stage_status["replay"], "interrupted")
        self.assertEqual(result.stage_status["assets"], "unmeasured")

    def test_simultaneous_boundaries_do_not_create_zero_length_time(self):
        result = summarize(0, 10, CLOCK, (
            stage("database", 0, 5),
            stage("replay", 5, 10),
            stage("assets", 0, 5),
        ))
        self.assertEqual(result.accounted_ms, 10)
        self.assertEqual(result.overlap_ms, 5)
        self.assertEqual(result.unique_ms["replay"], 5)
        self.assertEqual(result.uncovered_ms, 0)

    def test_three_way_overlap_and_zero_length_interval_reconcile(self):
        result = summarize(0, 12, CLOCK, (
            stage("database", 2, 10),
            stage("replay", 4, 8),
            stage("verification", 6, 10),
            stage("assets", 5, 5),
        ))
        self.assertEqual(result.accounted_ms, 8)
        self.assertEqual(result.overlap_ms, 6)
        self.assertEqual(sum(result.unique_ms.values()) + result.overlap_ms,
                         result.accounted_ms)
        self.assertEqual(result.uncovered_intervals, ((0, 2), (10, 12)))
        self.assertEqual(result.uncovered_ms, result.elapsed_ms - result.accounted_ms)

    def test_incompatible_clock_domains_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "clock"):
            summarize(0, 10, CLOCK, (stage("database", 0, 5, clock="other-clock"),))

    def test_timestamps_outside_trial_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            summarize(2, 10, CLOCK, (stage("database", 1, 5),))
        with self.assertRaisesRegex(ValueError, "outside"):
            summarize(2, 10, CLOCK, (stage("database", 3, 11),))

    def test_partial_interrupted_timestamps_are_checked_against_both_bounds(self):
        cases = (
            (2, 10, Interval("database", 11, None, CLOCK, "interrupted")),
            (2, 10, Interval("database", None, 1, CLOCK, "interrupted")),
            (2, None, Interval("database", None, 1, CLOCK, "interrupted")),
        )
        for trial_start, trial_finish, interval in cases:
            with self.subTest(trial=(trial_start, trial_finish), interval=interval):
                with self.assertRaisesRegex(ValueError, "outside"):
                    summarize(trial_start, trial_finish, CLOCK, (interval,))

    def test_bad_or_duplicate_stage_data_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "unsupported"):
            summarize(0, 10, CLOCK, (stage("unknown", 1, 2),))
        with self.assertRaisesRegex(ValueError, "timestamps"):
            summarize(0, 10, CLOCK, (stage("database", 1, None),))
        with self.assertRaisesRegex(ValueError, "integer"):
            summarize(0, 10, CLOCK, (stage("database", True, 2),))

    def test_malformed_status_types_are_rejected_as_invalid_data(self):
        for status in ([], {}, None, 1):
            with self.subTest(status=status):
                interval = Interval("database", 0, 5, CLOCK, status)
                with self.assertRaisesRegex(ValueError, "status"):
                    summarize(0, 10, CLOCK, (interval,))

    def test_many_distinct_intervals_are_swept_by_boundaries(self):
        intervals = tuple(
            stage("database", index * 2, index * 2 + 1)
            for index in range(10_000)
        )
        result = summarize(0, 20_000, CLOCK, intervals)
        self.assertEqual(result.accounted_ms, 10_000)
        self.assertEqual(result.unique_ms["database"], 10_000)
        self.assertEqual(result.uncovered_ms, 10_000)


if __name__ == "__main__":
    unittest.main()
