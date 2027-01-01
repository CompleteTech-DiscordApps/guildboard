"""Offline examples for synthetic GB-T11.02.02.T1 headroom duration."""

import unittest

from scripts.verification.t11_capacity_headroom_duration import (
    CapacitySample,
    IncrementalDemand,
    ResourceReading,
    analyze_headroom_duration,
)


def sample(timestamp, resources, *, complete=True):
    return CapacitySample(timestamp, resources, complete)


def reading(used, capacity, unit="units"):
    return ResourceReading(unit, used, capacity)


def addition(amount, unit="units"):
    return IncrementalDemand(unit, amount)


def analyze(samples, incremental, *, start=0, end=30, cadence=10):
    return analyze_headroom_duration(
        samples, incremental, start_ms=start, end_ms=end, cadence_ms=cadence,
    )


class HeadroomDurationTests(unittest.TestCase):
    def test_exact_fit_is_feasible(self):
        result = analyze(
            [sample(0, {"cpu": reading(6, 10)})], {"cpu": addition(4)}, end=10,
        )
        self.assertEqual(result["feasible_ms"], 10)
        self.assertEqual(result["infeasible_ms"], 0)
        self.assertEqual(result["unknown_ms"], 0)
        self.assertEqual(result["longest_contiguous_feasible_ms"], 10)
        self.assertEqual(result["intervals"][0]["slack"], {"cpu": 0})

    def test_shifting_bottleneck_is_reported_per_interval(self):
        rows = [
            sample(0, {"cpu": reading(5, 10), "memory": reading(5, 10)}),
            sample(10, {"cpu": reading(1, 10), "memory": reading(9, 10)}),
        ]
        result = analyze(rows, {"cpu": addition(5), "memory": addition(1)}, end=20)
        self.assertEqual(result["feasible_ms"], 20)
        self.assertEqual(result["intervals"][0]["limiting_resources"], ["cpu"])
        self.assertEqual(result["intervals"][1]["limiting_resources"], ["memory"])
        self.assertEqual(result["longest_contiguous_feasible_ms"], 20)

    def test_limiting_resources_ignore_unit_scale_and_include_all_deficits(self):
        # CPU has one core left out of ten; memory has 100 bytes left out of
        # 1,000. Their dimensionless headroom is equal under either unit scale.
        cores = analyze(
            [sample(0, {
                "cpu": reading(5, 10, "cores"),
                "memory": reading(500, 1000, "bytes"),
            })],
            {"cpu": addition(4, "cores"), "memory": addition(400, "bytes")},
            end=10,
        )
        millicores = analyze(
            [sample(0, {
                "cpu": reading(5000, 10000, "millicores"),
                "memory": reading(500, 1000, "bytes"),
            })],
            {"cpu": addition(4000, "millicores"), "memory": addition(400, "bytes")},
            end=10,
        )
        self.assertEqual(cores["intervals"][0]["limiting_resources"], ["cpu", "memory"])
        self.assertEqual(millicores["intervals"][0]["limiting_resources"], ["cpu", "memory"])

        # On infeasible intervals, every negative slack is limiting regardless
        # of the unrelated magnitudes of the resources' units.
        deficit_cores = analyze(
            [sample(0, {
                "cpu": reading(10, 10, "cores"),
                "memory": reading(1000, 1000, "bytes"),
            })],
            {"cpu": addition(1, "cores"), "memory": addition(100, "bytes")},
            end=10,
        )
        deficit_millicores = analyze(
            [sample(0, {
                "cpu": reading(10000, 10000, "millicores"),
                "memory": reading(1000, 1000, "bytes"),
            })],
            {"cpu": addition(1000, "millicores"), "memory": addition(100, "bytes")},
            end=10,
        )
        for result in (deficit_cores, deficit_millicores):
            self.assertEqual(result["intervals"][0]["status"], "infeasible")
            self.assertEqual(result["intervals"][0]["limiting_resources"], ["cpu", "memory"])

    def test_zero_capacity_exact_fit_has_defined_normalized_slack(self):
        result = analyze(
            [sample(0, {"cpu": reading(0, 0), "memory": reading(1, 10)})],
            {"cpu": addition(0), "memory": addition(9)}, end=10,
        )
        self.assertEqual(result["intervals"][0]["limiting_resources"], ["cpu", "memory"])

    def test_absent_required_resource_makes_interval_unknown(self):
        result = analyze(
            [sample(0, {"cpu": reading(2, 10)})],
            {"cpu": addition(1), "memory": addition(1)}, end=10,
        )
        self.assertEqual(result["unknown_ms"], 10)
        self.assertEqual(result["feasible_ms"], 0)
        self.assertEqual(result["intervals"][0]["missing_resources"], ["memory"])

    def test_incompatible_units_are_rejected(self):
        with self.assertRaises(ValueError):
            analyze(
                [sample(0, {"cpu": reading(2, 10, "millicores")})],
                {"cpu": addition(1, "cores")}, end=10,
            )

    def test_partial_final_interval_is_clipped_to_requested_end(self):
        result = analyze(
            [sample(0, {"cpu": reading(2, 10)}), sample(10, {"cpu": reading(3, 10)})],
            {"cpu": addition(1)}, end=15,
        )
        self.assertEqual(result["feasible_ms"], 15)
        self.assertEqual(result["unknown_ms"], 0)
        self.assertEqual(result["longest_contiguous_feasible_ms"], 15)
        self.assertEqual(result["intervals"][-1]["end_ms"], 15)

    def test_zero_incremental_demand_is_feasible_at_zero_headroom(self):
        result = analyze(
            [sample(0, {"cpu": reading(10, 10)})], {"cpu": addition(0)}, end=10,
        )
        self.assertEqual(result["feasible_ms"], 10)
        self.assertEqual(result["intervals"][0]["slack"], {"cpu": 0})

    def test_timestamp_gap_is_unknown_and_breaks_contiguous_span(self):
        rows = [
            sample(0, {"cpu": reading(2, 10)}),
            sample(20, {"cpu": reading(2, 10)}),
        ]
        result = analyze(rows, {"cpu": addition(1)}, end=30)
        self.assertEqual(result["feasible_ms"], 20)
        self.assertEqual(result["unknown_ms"], 10)
        self.assertEqual(result["longest_contiguous_feasible_ms"], 10)

    def test_incomplete_sample_is_unknown_and_breaks_contiguous_span(self):
        rows = [
            sample(0, {"cpu": reading(2, 10)}),
            sample(10, {"cpu": reading(2, 10)}, complete=False),
            sample(20, {"cpu": reading(2, 10)}),
        ]
        result = analyze(rows, {"cpu": addition(1)}, end=30)
        self.assertEqual(result["feasible_ms"], 20)
        self.assertEqual(result["unknown_ms"], 10)
        self.assertEqual(result["longest_contiguous_feasible_ms"], 10)

    def test_infeasible_interval_breaks_contiguous_span(self):
        rows = [
            sample(0, {"cpu": reading(2, 10)}),
            sample(10, {"cpu": reading(9, 10)}),
            sample(20, {"cpu": reading(2, 10)}),
        ]
        result = analyze(rows, {"cpu": addition(2)}, end=30)
        self.assertEqual(result["feasible_ms"], 20)
        self.assertEqual(result["infeasible_ms"], 10)
        self.assertEqual(result["unknown_ms"], 0)
        self.assertEqual(result["longest_contiguous_feasible_ms"], 10)

    def test_uncovered_edges_and_empty_samples_count_as_unknown(self):
        rows = [sample(5, {"cpu": reading(2, 10)})]
        result = analyze(rows, {"cpu": addition(1)}, start=0, end=20)
        self.assertEqual(result["feasible_ms"], 10)
        self.assertEqual(result["unknown_ms"], 10)
        empty = analyze([], {"cpu": addition(1)}, start=0, end=20)
        self.assertEqual(empty["unknown_ms"], 20)
        self.assertEqual(empty["longest_contiguous_feasible_ms"], 0)

    def test_rejects_bad_batches_values_and_resource_definitions(self):
        good = sample(0, {"cpu": reading(1, 2)})
        invalid = [
            [sample(0, {"cpu": reading(-1, 2)})],
            [sample(0, {"cpu": reading(1, True)})],
            [sample(0, {"cpu": reading(1, 2, " ")})],
            [sample(0, {"cpu": reading(1, 2, "millicores")})],
            [good, sample(0, {"cpu": reading(1, 2)})],
            [sample(0, {"cpu": reading(1, 2), "unknown": reading(1, 2)})],
        ]
        for rows in invalid:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                analyze(rows, {"cpu": addition(1)}, end=10)
        for amount in (True, -1, 1.0, 2**53):
            with self.subTest(amount=amount), self.assertRaises(ValueError):
                analyze([good], {"cpu": addition(amount)}, end=10)
        with self.assertRaises(ValueError):
            analyze([good], {"cpu": addition(1)}, start=10, end=10)

    def test_rejects_unbounded_sample_batch(self):
        with self.assertRaises(ValueError):
            analyze([sample(i, {}) for i in range(10_001)], {"cpu": addition(0)}, end=20_000)


if __name__ == "__main__":
    unittest.main()
