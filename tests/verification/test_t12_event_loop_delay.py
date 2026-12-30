"""Offline synthetic evaluator checks for GB-T12 event-loop delay p99."""

import unittest

from scripts.verification.t12_event_loop_delay import evaluate_run


def run(**overrides):
    data = {
        "run_id": "run-a",
        "process_id": "server-1",
        "unit": "ms",
        "warmup_ms": 60_000,
        "steady_ms": 900_000,
        "drain_ms": 10_000,
        "sample_interval_ms": 100_000,
        "warmup_sample_count": 2,
        "steady_sample_count": 9,
        "drain_sample_count": 1,
        "generator_scheduling_lag_unit": "ms",
        "server_delay_samples": [
            {"process_id": "server-1", "value": value}
            for value in (10, 20, 30, 40, 50, 10, 20, 30, 40)
        ],
        "generator_scheduling_lag_samples": [0, 0, 2, 1],
    }
    data.update(overrides)
    return data


class EventLoopDelayTests(unittest.TestCase):
    def test_nearest_rank_equality_at_threshold_is_inclusive(self):
        result = evaluate_run(run())
        self.assertEqual(result["p99_ms"], "50")
        self.assertEqual(result["result"], "pass")
        self.assertEqual(result["sample_count"], 9)

    def test_one_microsecond_over_threshold_fails_without_rounding(self):
        data = run(unit="us", server_delay_samples=[
            {"process_id": "server-1", "value": value}
            for value in (1000, 2000, 3000, 4000, 50001, 1000, 2000, 3000, 4000)
        ])
        result = evaluate_run(data)
        self.assertEqual(result["p99_ms"], "50.001")
        self.assertEqual(result["result"], "fail")

    def test_bucket_interval_below_threshold_passes(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 40, "count": 8}, {"upper": 50, "count": 9}
        ])
        result = evaluate_run(data)
        self.assertEqual(result["p99_interval_ms"], ["40", "50"])
        self.assertEqual(result["result"], "pass")

    def test_histogram_accepts_zero_count_leading_buckets(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 10, "count": 0}, {"upper": 40, "count": 8},
            {"upper": 50, "count": 9},
        ])
        result = evaluate_run(data)
        self.assertEqual(result["p99_interval_ms"], ["40", "50"])
        self.assertEqual(result["result"], "pass")

    def test_bucket_interval_straddling_threshold_is_inconclusive(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 49, "count": 8}, {"upper": 51, "count": 9}
        ])
        result = evaluate_run(data)
        self.assertEqual(result["p99_interval_ms"], ["49", "51"])
        self.assertEqual(result["result"], "inconclusive")

    def test_bucket_interval_above_threshold_fails(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 51, "count": 8}, {"upper": 60, "count": 9}
        ])
        self.assertEqual(evaluate_run(data)["result"], "fail")

    def test_histogram_lower_bound_equal_to_threshold_is_exclusive(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 50, "count": 8}, {"upper": 60, "count": 9}
        ])
        result = evaluate_run(data)
        self.assertEqual(result["p99_interval_ms"], ["50", "60"])
        self.assertEqual(result["result"], "fail")

    def test_exact_decimal_precision_is_preserved_for_samples_and_buckets(self):
        above = "50.000000000000000000000000001"
        samples = run(server_delay_samples=[
            {"process_id": "server-1", "value": above} for _ in range(9)
        ])
        sample_result = evaluate_run(samples)
        self.assertEqual(sample_result["p99_ms"], above)
        self.assertEqual(sample_result["result"], "fail")

        buckets = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 50, "count": 8}, {"upper": above, "count": 9}
        ])
        bucket_result = evaluate_run(buckets)
        self.assertEqual(bucket_result["p99_interval_ms"], ["50", above])
        self.assertEqual(bucket_result["result"], "fail")

    def test_short_steady_interval_is_inconclusive(self):
        result = evaluate_run(run(steady_ms=899_999))
        self.assertEqual(result["result"], "inconclusive")
        self.assertIn("steady interval is shorter than 900000 ms", result["limitations"])

    def test_empty_samples_are_inconclusive_and_counts_are_reported(self):
        data = run(steady_sample_count=0, server_delay_samples=[])
        result = evaluate_run(data)
        self.assertEqual(result["result"], "inconclusive")
        self.assertEqual(result["sample_count"], 0)
        self.assertEqual(result["coverage"]["observed_samples"], 0)

    def test_missing_sample_interval_is_inconclusive(self):
        data = run()
        del data["sample_interval_ms"]
        result = evaluate_run(data)
        self.assertEqual(result["result"], "inconclusive")
        self.assertIn("sample interval is missing", result["limitations"])

    def test_partial_sampling_coverage_is_inconclusive(self):
        result = evaluate_run(run(steady_sample_count=8, server_delay_samples=[
            {"process_id": "server-1", "value": 20}
        ] * 8))
        self.assertEqual(result["coverage"], {
            "expected_samples": 9, "observed_samples": 8, "fraction": "0.8888888889"
        })
        self.assertEqual(result["result"], "inconclusive")

    def test_generator_scheduling_lag_is_reported_separately(self):
        result = evaluate_run(run())
        self.assertEqual(result["generator_scheduling_lag_ms"]["sample_count"], 4)
        self.assertEqual(result["generator_scheduling_lag_ms"]["p99_ms"], "2")
        self.assertNotEqual(result["p99_ms"], result["generator_scheduling_lag_ms"]["p99_ms"])

    def test_mixed_process_samples_are_rejected(self):
        data = run()
        data["server_delay_samples"][0]["process_id"] = "server-2"
        with self.assertRaisesRegex(ValueError, "mixed server processes"):
            evaluate_run(data)

    def test_nonmonotonic_histogram_counts_are_rejected(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 40, "count": 8}, {"upper": 50, "count": 7}
        ])
        with self.assertRaisesRegex(ValueError, "counts must be monotonic"):
            evaluate_run(data)

    def test_histogram_must_cover_declared_sample_count(self):
        data = run(server_delay_samples=None, server_delay_buckets=[
            {"upper": 40, "count": 8}
        ])
        with self.assertRaisesRegex(ValueError, "final bucket count"):
            evaluate_run(data)


if __name__ == "__main__":
    unittest.main()
