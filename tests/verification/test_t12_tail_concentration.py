"""Focused tests for the synthetic T12 slow-observation interval diagnostic."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_statistics import Observation, summarize_run
from scripts.verification.t12_tail_concentration import summarize_tail_concentration


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def summarize(rows, *, end=8, warmup=0, interval=1, threshold=80):
    return summarize_tail_concentration(
        rows,
        metric="ack",
        threshold_ms=threshold,
        interval_seconds=interval,
        run_started_at=at(0),
        warmup_ended_at=at(warmup),
        run_ended_at=at(end),
    )


class TailConcentrationTests(unittest.TestCase):
    def test_identical_percentiles_show_clustered_and_dispersed_slow_intervals(self):
        clustered = [Observation(at(i), metrics_ms={"ack": value}) for i, value in enumerate(
            (100, 110, 10, 20, 30, 40, 50, 60)
        )]
        dispersed = [Observation(at(i), metrics_ms={"ack": value}) for i, value in enumerate(
            (100, 10, 110, 20, 30, 40, 50, 60)
        )]
        overall_a = summarize_run(clustered, run_started_at=at(0), warmup_ended_at=at(0), run_ended_at=at(8))
        overall_b = summarize_run(dispersed, run_started_at=at(0), warmup_ended_at=at(0), run_ended_at=at(8))
        self.assertEqual(overall_a["metrics"]["ack"]["p95_ms"], overall_b["metrics"]["ack"]["p95_ms"])
        first, second = summarize(clustered), summarize(dispersed)
        self.assertEqual(first["metric_counts"], second["metric_counts"])
        self.assertEqual(first["longest_consecutive_exceedance_intervals"], 2)
        self.assertEqual(second["longest_consecutive_exceedance_intervals"], 1)

    def test_warmup_boundary_internal_boundary_and_run_end_are_partitioned(self):
        rows = [
            Observation(at(1), metrics_ms={"ack": 90}),  # warmup offer excluded
            Observation(at(2), at(3), at(7), "success", {"ack": 100}),  # warmup end, late completion
            Observation(at(4), metrics_ms={"ack": 80}),  # internal boundary starts interval 2
            Observation(at(8), metrics_ms={"ack": 70}),  # run end goes in final interval
        ]
        result = summarize(rows, end=8, warmup=2, interval=2)
        self.assertEqual(result["run_counts"], {
            "offered": 3, "started": 1, "completed": 1, "not_started": 2, "outstanding": 0
        })
        self.assertEqual([bucket["offered"] for bucket in result["intervals"]], [1, 1, 1])
        self.assertEqual([bucket["above_threshold"] for bucket in result["intervals"]], [1, 0, 0])
        self.assertFalse(result["final_interval_partial"])

    def test_absent_and_explicitly_missing_metrics_count_as_missing(self):
        rows = [
            Observation(at(0), metrics_ms={"ack": None}),
            Observation(at(1)),
            Observation(at(2), metrics_ms={"ack": 80}),
            Observation(at(3), metrics_ms={"ack": 79}),
            Observation(at(4), metrics_ms={"ack": 81}),
        ]
        result = summarize(rows, interval=2, end=5, threshold=80)
        self.assertEqual(result["metric_counts"], {
            "above_threshold": 1, "at_threshold": 1, "below_threshold": 1, "missing": 2
        })
        self.assertEqual(sum(result["metric_counts"].values()), result["run_counts"]["offered"])

    def test_idle_intervals_and_final_partial_interval_are_exposed(self):
        rows = [Observation(at(0), metrics_ms={"ack": 90}), Observation(at(5), metrics_ms={"ack": 10})]
        result = summarize(rows, end=5.5, interval=2)
        self.assertEqual(result["idle_interval_indices"], [1])
        self.assertEqual(result["final_interval_partial"], True)
        self.assertEqual([(row["start_seconds"], row["end_seconds"], row["partial"])
                          for row in result["intervals"]],
                         [(0, 2.0, False), (2.0, 4.0, False), (4.0, 5.5, True)])

    def test_fractional_width_uses_exact_microsecond_boundaries(self):
        rows = [
            Observation(at(0.3), metrics_ms={"ack": 90}),
            Observation(at(0.5), metrics_ms={"ack": 90}),
        ]
        result = summarize(rows, end=0.7, interval=0.1)
        self.assertEqual(len(result["intervals"]), 7)
        self.assertEqual([bucket["index"] for bucket in result["intervals"] if bucket["offered"]], [3, 5])
        self.assertFalse(result["final_interval_partial"])

    def test_interval_width_that_rounds_below_datetime_resolution_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "at least one microsecond"):
            summarize([], interval=0.0000001)

    def test_interval_count_over_documented_limit_is_rejected_before_bucketing(self):
        with self.assertRaisesRegex(ValueError, "interval count exceeds maximum of 10000"):
            summarize([], end=60, interval=0.000001)

    def test_reported_interval_width_matches_effective_microsecond_width(self):
        result = summarize([], end=0.000005, interval=0.0000014)
        self.assertEqual(result["interval_seconds"], 0.000001)
        self.assertEqual(len(result["intervals"]), 5)

    def test_reversed_input_order_produces_identical_result(self):
        rows = [Observation(at(i), metrics_ms={"ack": value}) for i, value in
                ((0, 90), (1, 20), (2, None), (3, 100))]
        self.assertEqual(summarize(rows), summarize(list(reversed(rows))))

    def test_threshold_and_interval_validation(self):
        for threshold in (-1, float("inf"), True):
            with self.assertRaisesRegex(ValueError, "threshold_ms"):
                summarize([], threshold=threshold)
        for interval in (0, -1, float("nan"), True):
            with self.assertRaisesRegex(ValueError, "interval_seconds"):
                summarize([], interval=interval)

    def test_observations_must_be_reusable_sequence(self):
        with self.assertRaisesRegex(ValueError, "observations must be a list or tuple"):
            summarize(iter([Observation(at(0), metrics_ms={"ack": 1})]))


if __name__ == "__main__":
    unittest.main()
