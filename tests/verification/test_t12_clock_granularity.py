"""Synthetic uncertainty tests for timestamp-rounded T12 latency samples."""

import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal, localcontext

from scripts.verification.t12_clock_granularity import DurationRecord, summarize_run
from scripts.verification.t12_load_statistics import Observation, summarize_run as summarize_exact


def record(sample_id, start, end, start_resolution=0, end_resolution=0):
    return DurationRecord(sample_id, start, end, start_resolution, end_resolution)


class ClockGranularityTests(unittest.TestCase):
    def test_exact_observations_match_existing_nearest_rank_statistics(self):
        values = [Decimal(value) for value in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 10, 12, 15, 18, 20, 21, 30, 40, 50)]
        rows = [record(f"sample-{index:02d}", 0, value) for index, value in enumerate(values)]
        result = summarize_run(rows)

        base = datetime(2026, 12, 30, tzinfo=timezone.utc)
        observations = [
            Observation(base + timedelta(milliseconds=index),
                        base + timedelta(milliseconds=index),
                        base + timedelta(milliseconds=index) + timedelta(milliseconds=float(value)),
                        "success", {"latency": float(value)})
            for index, value in enumerate(values, start=1)
        ]
        exact = summarize_exact(
            observations, run_started_at=base,
            warmup_ended_at=base, run_ended_at=base + timedelta(seconds=1)
        )["metrics"]["latency"]
        for percentile in (95, 99):
            interval = result["percentiles"][f"p{percentile}_ms"]
            observed = Decimal(str(exact[f"p{percentile}_ms"]))
            self.assertEqual(Decimal(interval["lower"]), observed)
            self.assertEqual(Decimal(interval["upper"]), observed)

    def test_bounds_are_exact_under_low_ambient_decimal_precision(self):
        with localcontext() as context:
            context.prec = 16
            result = summarize_run(
                [record("a", 1798690000000, 1798690000001, "0.001", "0.001")],
                budget_ms="1.0005",
            )

        interval = result["samples"][0]["duration_ms"]
        self.assertEqual(Decimal(interval["lower"]), Decimal("0.999"))
        self.assertEqual(Decimal(interval["upper"]), Decimal("1.001"))
        self.assertTrue(result["percentiles"]["p95_ms"]["budget_within_uncertainty"])

    def test_bounds_preserve_more_than_default_context_precision(self):
        result = summarize_run([
            record(
                "a", "1798690000000",
                "1798690000001.0000000000000005", "0.001", "0.001",
            )
        ])

        self.assertEqual(result["samples"][0]["duration_ms"], {
            "lower": "0.9990000000000005",
            "upper": "1.0010000000000005",
        })

    def test_coarse_timestamps_can_have_zero_observed_duration(self):
        result = summarize_run([record("a", 1000, 1000, 1000, 1000)], budget_ms=250)
        self.assertEqual(result["samples"][0]["duration_ms"], {"lower": "0", "upper": "1000"})
        self.assertTrue(result["percentiles"]["p95_ms"]["budget_within_uncertainty"])
        self.assertTrue(result["percentiles"]["p99_ms"]["budget_within_uncertainty"])

    def test_impossible_ordering_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "impossible timestamp ordering"):
            summarize_run([record("a", 20, 10, 2, 2)])

    def test_mixed_resolutions_and_rank_boundary_ties(self):
        rows = [
            record("a", 0, 1, 0, 0),
            record("b", 0, 2, 0, 0),
            record("c", 0, 2, 0, 4),
            record("d", 0, 3, 0, 0),
        ]
        result = summarize_run(rows, budget_ms=Decimal("2.5"))
        # For four records nearest-rank p95 and p99 both select rank four.
        self.assertEqual(result["percentiles"]["p95_ms"], {
            "lower": "3", "upper": "4", "budget_within_uncertainty": False
        })
        self.assertEqual(result["percentiles"]["p99_ms"], result["percentiles"]["p95_ms"])

    def test_ties_on_nearest_rank_boundary_preserve_conservative_bounds(self):
        rows = [record(f"low-{index:02d}", 0, 1) for index in range(18)]
        rows.extend((record("tie-a", 0, 5), record("tie-b", 0, 5, 0, 4)))
        result = summarize_run(rows, budget_ms=6)
        self.assertEqual(result["percentiles"]["p95_ms"], {
            "lower": "3", "upper": "5", "budget_within_uncertainty": False
        })
        self.assertEqual(result["percentiles"]["p99_ms"], {
            "lower": "5", "upper": "7", "budget_within_uncertainty": True
        })

    def test_permutations_produce_identical_deterministic_output(self):
        rows = [record("z", 100, 103, 2, 4), record("a", 10, 10, 10, 10),
                record("m", 50, 57, 1, 3)]
        expected = summarize_run(rows, budget_ms="5")
        self.assertEqual(summarize_run(list(reversed(rows)), budget_ms="5"), expected)
        self.assertEqual(summarize_run([rows[1], rows[2], rows[0]], budget_ms="5"), expected)

    def test_invalid_records_are_rejected_without_echoing_payload_values(self):
        cases = [
            ([object()], "must be a DurationRecord"),
            ([record(" ", 0, 1)], "sample_id must be a nonempty string"),
            ([record("a", 0, 1, -1, 1)], "resolutions must be nonnegative"),
            ([record("a", 0, 1, 1, "NaN")], "finite decimal value"),
            ([record("a", 0, 1), record("a", 1, 2)], "sample IDs must be unique"),
            ([], "at least one duration record"),
        ]
        for rows, message in cases:
            with self.subTest(message=message):
                with self.assertRaisesRegex(ValueError, message) as raised:
                    summarize_run(rows)
                self.assertNotIn("payload", str(raised.exception))

    def test_invalid_budget_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "budget_ms must be nonnegative"):
            summarize_run([record("a", 0, 1)], budget_ms=-1)
        with self.assertRaisesRegex(ValueError, "finite decimal value"):
            summarize_run([record("a", 0, 1)], budget_ms="Infinity")


if __name__ == "__main__":
    unittest.main()
