"""Focused synthetic load statistic tests for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_statistics import Observation, summarize_run


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def summarize(rows, *, end=20, warmup=0):
    return summarize_run(
        rows,
        run_started_at=at(0),
        warmup_ended_at=at(warmup),
        run_ended_at=at(end),
    )


class LoadStatisticsTests(unittest.TestCase):
    def test_unsorted_samples_use_nearest_rank_and_count_observations(self):
        rows = [
            Observation(at(3), at(3.3), at(4), "success", {"ack": 30}),
            Observation(at(1), at(1.1), at(2), "success", {"ack": 10}),
            Observation(at(2), at(2.2), at(3), "success", {"ack": 20}),
        ]

        result = summarize(rows)

        self.assertEqual((result["offered"], result["started"], result["completed"]), (3, 3, 3))
        self.assertEqual(result["metrics"]["ack"], {
            "sample_count": 3, "missing_count": 0, "p95_ms": 30.0, "p99_ms": 30.0
        })
        self.assertEqual(result["scheduling_lag_ms"], {
            "sample_count": 3, "p95": 300.0, "p99": 300.0
        })

    def test_tied_values_keep_nearest_rank_value(self):
        rows = [
            Observation(at(i), at(i), at(i + 0.1), "success", {"ack": value})
            for i, value in enumerate((7, 7, 7, 9), start=1)
        ]
        result = summarize(rows)
        self.assertEqual(result["metrics"]["ack"]["p95_ms"], 9.0)
        self.assertEqual(result["metrics"]["ack"]["p99_ms"], 9.0)

    def test_one_sample_has_both_percentiles_and_explicit_missing_is_not_zero(self):
        rows = [
            Observation(at(1), at(1.05), at(1.2), "success", {"ack": 12.5, "peer": None})
        ]
        result = summarize(rows)
        self.assertEqual(result["metrics"]["ack"], {
            "sample_count": 1, "missing_count": 0, "p95_ms": 12.5, "p99_ms": 12.5
        })
        self.assertEqual(result["metrics"]["peer"], {
            "sample_count": 0, "missing_count": 1, "p95_ms": None, "p99_ms": None
        })

    def test_no_completions_reports_zero_counts_and_empty_distributions(self):
        result = summarize([Observation(at(1), metrics_ms={"ack": None})])
        self.assertEqual((result["offered"], result["started"], result["completed"]), (1, 0, 0))
        self.assertEqual(result["not_started"], 1)
        self.assertEqual(result["outstanding"], 0)
        self.assertEqual(result["scheduling_lag_ms"], {
            "sample_count": 0, "p95": None, "p99": None
        })
        self.assertEqual(result["metrics"]["ack"]["sample_count"], 0)
        self.assertIsNone(result["metrics"]["ack"]["p95_ms"])

    def test_impossible_timestamp_order_is_rejected(self):
        bad = Observation(at(2), at(1), at(3), "success")
        with self.assertRaisesRegex(ValueError, "started_at is out of order"):
            summarize([bad])

    def test_completion_before_start_is_rejected(self):
        bad = Observation(at(1), at(3), at(2), "success")
        with self.assertRaisesRegex(ValueError, "completed_at is out of order"):
            summarize([bad])

    def test_outstanding_work_and_each_terminal_outcome_remain_distinct(self):
        outcomes = ("timeout", "loss", "conflict", "rejection", "throttle")
        rows = [
            Observation(at(i), at(i + 0.1), at(i + 0.2), outcome)
            for i, outcome in enumerate(outcomes, start=1)
        ]
        rows.extend((Observation(at(7), at(7.1)), Observation(at(8))))
        result = summarize(rows)
        self.assertEqual((result["offered"], result["started"], result["completed"]), (7, 6, 5))
        self.assertEqual(result["outstanding"], 1)
        self.assertEqual(result["not_started"], 1)
        for outcome in outcomes:
            self.assertEqual(result["outcomes"][outcome], 1)
        self.assertEqual(result["outcomes"]["success"], 0)

    def test_warmup_offers_are_excluded_even_if_they_complete_later(self):
        rows = [
            Observation(at(1), at(2), at(4), "success", {"ack": 100}),
            Observation(at(5), at(6), at(8), "success", {"ack": 20}),
        ]
        result = summarize(rows, warmup=3)
        self.assertEqual((result["offered"], result["started"], result["completed"]), (1, 1, 1))
        self.assertEqual(result["metrics"]["ack"]["sample_count"], 1)
        self.assertEqual(result["metrics"]["ack"]["p95_ms"], 20.0)

    def test_run_boundaries_and_latency_values_are_validated(self):
        with self.assertRaisesRegex(ValueError, "run timestamps"):
            summarize_run([], run_started_at=at(2), warmup_ended_at=at(1), run_ended_at=at(3))
        with self.assertRaisesRegex(ValueError, "finite and nonnegative"):
            summarize([Observation(at(1), at(1), at(2), "success", {"ack": float("nan")})])


if __name__ == "__main__":
    unittest.main()
