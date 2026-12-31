"""Focused synthetic metric coverage tests for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_statistics import Observation, summarize_run
from scripts.verification.t12_metric_coverage import summarize_metric_coverage


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def coverage(rows, inventory, totals, *, warmup=0, end=20):
    return summarize_metric_coverage(
        rows,
        inventory,
        sample_totals=totals,
        run_started_at=at(0),
        warmup_ended_at=at(warmup),
        run_ended_at=at(end),
    )


class MetricCoverageTests(unittest.TestCase):
    def test_metric_missing_from_every_row_is_visible_and_has_zero_samples(self):
        rows = [Observation(at(1)), Observation(at(2), at(3), None)]

        report = coverage(rows, [{"ack"}, {"ack"}], {"ack": 0})

        self.assertEqual(report["metrics"]["ack"], {
            "applicable_offers": 2,
            "not_applicable_offers": 0,
            "absent_keys": 2,
            "explicit_missing_values": 0,
            "recorded_zero_values": 0,
            "recorded_nonzero_values": 0,
            "unexpected_values": 0,
        })
        self.assertEqual(report["sample_totals"], {"ack": 0})
        self.assertNotIn("ack", summarize_run(
            rows,
            run_started_at=at(0),
            warmup_ended_at=at(0),
            run_ended_at=at(20),
        )["metrics"])

    def test_sparse_cohorts_separate_missing_zero_unexpected_and_not_applicable(self):
        rows = [
            Observation(at(1), at(1.1), at(2), "success", {"ack": None, "extra": 4}),
            Observation(at(2), at(2.1), at(3), "success", {"ack": 0, "peer": 0}),
            Observation(at(3), at(3.1), at(4), "success", {"ack": 5}),
        ]

        report = coverage(rows, [{"ack"}, {"ack"}, {"ack", "peer"}], {"ack": 2, "peer": 1})

        self.assertEqual(report["metrics"]["ack"], {
            "applicable_offers": 3,
            "not_applicable_offers": 0,
            "absent_keys": 0,
            "explicit_missing_values": 1,
            "recorded_zero_values": 1,
            "recorded_nonzero_values": 1,
            "unexpected_values": 0,
        })
        self.assertEqual(report["metrics"]["peer"]["not_applicable_offers"], 2)
        self.assertEqual(report["metrics"]["peer"]["unexpected_values"], 1)
        self.assertEqual(report["metrics"]["extra"]["unexpected_values"], 1)
        self.assertEqual(report["metrics"]["extra"]["not_applicable_offers"], 3)

    def test_interrupted_attempt_retains_coverage_and_warmup_alignment(self):
        rows = [
            Observation(at(1), at(2), at(3), "success", {"ack": 90}),
            Observation(at(4), at(5), None, metrics_ms={"ack": None}),
            Observation(at(6), metrics_ms={"ack": 7}),
        ]

        report = coverage(rows, [{"ack"}, {"ack"}, {"ack"}], {"ack": 1}, warmup=3)

        self.assertEqual(report["offered"], 2)
        self.assertEqual(report["metrics"]["ack"]["explicit_missing_values"], 1)
        self.assertEqual(report["metrics"]["ack"]["recorded_nonzero_values"], 1)
        self.assertEqual(report["metrics"]["ack"]["absent_keys"], 0)

    def test_duplicate_expectations_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate expected metric"):
            coverage([Observation(at(1))], [["ack", "ack"]], {"ack": 0})

    def test_inventory_outside_run_and_sample_total_mismatch_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "one entry per offer"):
            coverage([Observation(at(1))], [{"ack"}, {"ack"}], {"ack": 0})
        with self.assertRaisesRegex(ValueError, "does not match summarize_run"):
            coverage([Observation(at(1), metrics_ms={"ack": 0})], [{"ack"}], {"ack": 0})

    def test_an_expectation_on_a_warmup_row_does_not_add_a_measured_offer(self):
        rows = [Observation(at(1), metrics_ms={"ack": 100}), Observation(at(4))]

        report = coverage(rows, [{"ack"}, {"ack"}], {"ack": 0}, warmup=3)

        self.assertEqual(report["offered"], 1)
        self.assertEqual(report["metrics"]["ack"]["applicable_offers"], 1)
        self.assertEqual(report["metrics"]["ack"]["absent_keys"], 1)


if __name__ == "__main__":
    unittest.main()
