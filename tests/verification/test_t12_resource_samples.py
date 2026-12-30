import unittest

from scripts.verification.t12_resource_samples import analyze_resource_samples


def sample(at, *, host="host-a", run="run-1", cpu=70, memory=20, capacity=100,
           disk=20, disk_capacity=100, delay=50):
    return {
        "at_ms": at,
        "host_id": host,
        "run_id": run,
        "cpu_percent": cpu,
        "available_memory": memory,
        "memory_capacity": capacity,
        "free_data_disk": disk,
        "data_disk_capacity": disk_capacity,
        "event_loop_delay": delay,
    }


def workload(samples):
    return {
        "run_id": "run-1",
        "host_id": "host-a",
        "units": {
            "cpu": "percent",
            "memory": "bytes",
            "disk": "bytes",
            "event_loop_delay": "ms",
        },
        "intervals": {
            "warmup": {"start_ms": 0, "end_ms": 10},
            "steady": {"start_ms": 10, "end_ms": 50},
            "drain": {"start_ms": 50, "end_ms": 60},
        },
        "samples": samples,
    }


class ResourceSampleAnalyzerTests(unittest.TestCase):
    def test_separates_warmup_steady_drain_and_keeps_gaps(self):
        result = analyze_resource_samples(workload([
            sample(0, cpu=100, delay=900),
            sample(10),
            sample(30, cpu=71, memory=19, disk=19, delay=51),
            sample(50, cpu=100, delay=900),
        ]))

        self.assertEqual(result["phase_counts"], {"warmup": 1, "steady": 2, "drain": 1})
        self.assertEqual(result["steady_gaps_ms"], [20])
        self.assertEqual(result["comparisons"]["cpu"]["sample_count"], 2)
        self.assertEqual(result["comparisons"]["cpu"]["violating_count"], 1)
        self.assertEqual(result["comparisons"]["available_memory"]["violating_count"], 1)
        self.assertEqual(result["comparisons"]["free_data_disk"]["violating_count"], 1)

    def test_uses_each_sample_capacity_after_midrun_capacity_change(self):
        result = analyze_resource_samples(workload([
            sample(10, memory=20, capacity=100),
            sample(30, memory=40, capacity=200),
        ]))

        comparison = result["comparisons"]["available_memory"]
        self.assertEqual(comparison["sample_count"], 2)
        self.assertEqual(comparison["passing_count"], 2)
        self.assertTrue(comparison["passes"])

    def test_zero_capacity_denominator_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "capacity must be positive"):
            analyze_resource_samples(workload([sample(10, capacity=0)]))

    def test_missing_metric_is_not_filled_from_neighbors(self):
        missing = sample(30)
        del missing["cpu_percent"]
        result = analyze_resource_samples(workload([sample(10), missing, sample(40)]))

        comparison = result["comparisons"]["cpu"]
        self.assertEqual(comparison["sample_count"], 2)
        self.assertEqual(comparison["missing_count"], 1)
        self.assertEqual(comparison["steady_observation_count"], 3)

    def test_wrong_host_and_wrong_run_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "host_id does not match"):
            analyze_resource_samples(workload([sample(10, host="host-b")]))
        with self.assertRaisesRegex(ValueError, "run_id does not match"):
            analyze_resource_samples(workload([sample(10, run="run-2")]))

    def test_boundaries_are_half_open_and_thresholds_are_inclusive_as_documented(self):
        result = analyze_resource_samples(workload([
            sample(9, cpu=100),
            sample(10, cpu=70, memory=20, disk=20, delay=50),
            sample(50, cpu=100),
        ]))

        self.assertEqual(result["phase_counts"], {"warmup": 1, "steady": 1, "drain": 1})
        for key in ("cpu", "available_memory", "free_data_disk", "event_loop_delay_p99"):
            self.assertTrue(result["comparisons"][key]["passes"])

    def test_event_loop_p99_uses_nearest_rank_and_retains_an_isolated_spike(self):
        delays = [1] * 98 + [51, 900]
        record = workload([
            sample(10 + index, delay=delay) for index, delay in enumerate(delays)
        ])
        record["intervals"]["steady"]["end_ms"] = 200
        record["intervals"]["drain"] = {"start_ms": 200, "end_ms": 210}
        result = analyze_resource_samples(record)

        comparison = result["comparisons"]["event_loop_delay_p99"]
        self.assertEqual(comparison["sample_count"], 100)
        self.assertEqual(comparison["nearest_rank_p99_ms"], 51)
        self.assertEqual(comparison["violating_count"], 2)
        self.assertFalse(comparison["passes"])

    def test_sample_order_and_interval_definitions_are_validated(self):
        with self.assertRaisesRegex(ValueError, "samples must be ordered"):
            analyze_resource_samples(workload([sample(30), sample(20)]))
        bad = workload([])
        bad["intervals"]["steady"] = {"start_ms": 9, "end_ms": 50}
        with self.assertRaisesRegex(ValueError, "intervals must not overlap"):
            analyze_resource_samples(bad)


if __name__ == "__main__":
    unittest.main()
