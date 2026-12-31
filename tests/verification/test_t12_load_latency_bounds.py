"""Synthetic per-run latency bounds for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone
from itertools import product

from scripts.verification.t12_load_latency_bounds import summarize_latency_bounds
from scripts.verification.t12_load_statistics import Observation, summarize_run


START = datetime(2026, 12, 30, tzinfo=timezone.utc)
STEADY = START + timedelta(seconds=1)
END = STEADY + timedelta(seconds=10)
WINDOW = dict(run_started_at=START, warmup_ended_at=STEADY, run_ended_at=END)


def report(rows, flags, metric="peer"):
    return summarize_latency_bounds(rows, flags, metric=metric, **WINDOW)


def timed(values):
    rows = [Observation(STEADY, metrics_ms={"peer": value}) for value in values]
    return report(rows, [True] * len(rows))


def nearest_rank(values, percentile):
    """Find the first value at which the empirical CDF reaches the percentile."""
    for index, value in enumerate(sorted(values), start=1):
        if 100 * index >= percentile * len(values):
            return value
    return None


class LoadLatencyBoundsTests(unittest.TestCase):
    def test_bounds_match_extrema_over_completed_populations(self):
        # Include non-maximum ranks for both percentiles as well as tiny runs.
        for size in (1, 2, 3, 4, 19, 20, 21, 99, 100, 101):
            for missing in range(min(3, size) + 1):
                observed = [i % 7 for i in reversed(range(size - missing))]
                quantiles = timed(observed + [None] * missing)["quantiles"]
                for percentile in (95, 99):
                    with self.subTest(size=size, missing=missing, percentile=percentile):
                        bounds = quantiles[f"p{percentile}"]
                        self.assertEqual(bounds["observed_ms"], nearest_rank(observed, percentile))
                        # Raising the largest possible completion above all observations
                        # changes the maximum exactly when there is no finite upper bound.
                        for ceiling in (10, 10_000):
                            completions = [
                                nearest_rank(observed + list(extra), percentile)
                                for extra in product((0, 2.5, 6, ceiling), repeat=missing)
                            ]
                            self.assertEqual(bounds["lower_ms"], min(completions))
                            maximum = max(completions)
                            self.assertEqual(bounds["upper_unbounded"], maximum == ceiling)
                            expected_upper = None if maximum == ceiling else maximum
                            self.assertEqual(bounds["upper_ms"], expected_upper)

    def test_rank_thresholds_use_eligible_population_and_observed_sample_separately(self):
        # At exactly 95 observations out of 100, p95 is bounded and p99 is not.
        result = timed(list(range(95, 0, -1)) + [None] * 5)
        self.assertEqual(result["quantiles"]["p95"], {
            "rank": 95, "observed_ms": 91, "lower_ms": 90,
            "upper_ms": 95, "upper_unbounded": False,
        })
        self.assertEqual(result["quantiles"]["p99"], {
            "rank": 99, "observed_ms": 95, "lower_ms": 94,
            "upper_ms": None, "upper_unbounded": True,
        })
        for rank in (95, 99):
            for count in (rank - 1, rank, rank + 1):
                with self.subTest(rank=rank, count=count):
                    values = list(range(1, count + 1)) + [None] * (100 - count)
                    bounds = timed(values)["quantiles"][f"p{rank}"]
                    self.assertEqual(bounds["upper_unbounded"], count < rank)
                    self.assertEqual(bounds["upper_ms"], None if count < rank else rank)

    def test_all_missing_includes_absent_keys_and_explicit_none(self):
        rows = [Observation(STEADY), Observation(END, metrics_ms={"peer": None})]
        result = report(rows, [True, True])
        self.assertEqual((result["sample_count"], result["missing_count"]), (0, 2))
        for bounds in result["quantiles"].values():
            self.assertEqual(bounds, {
                "rank": 2, "observed_ms": None, "lower_ms": 0,
                "upper_ms": None, "upper_unbounded": True,
            })

    def test_one_observed_value_can_bound_only_the_higher_rank_away_from_zero(self):
        result = timed([12.5] + [None] * 19)
        p95, p99 = result["quantiles"]["p95"], result["quantiles"]["p99"]
        self.assertEqual((p95["observed_ms"], p99["observed_ms"]), (12.5, 12.5))
        self.assertEqual((p95["lower_ms"], p99["lower_ms"]), (0, 12.5))
        self.assertTrue(p95["upper_unbounded"] and p99["upper_unbounded"])

    def test_no_eligible_population_has_no_quantiles(self):
        for rows, flags in (
            ([], []), ([Observation(STEADY)], [False]), ([Observation(START)], [True]),
        ):
            result = report(rows, flags)
            self.assertEqual(result["eligible_count"], 0)
            self.assertEqual(result["missing_count"], 0)
            self.assertEqual(result["quantiles"], {"p95": None, "p99": None})

    def test_zero_is_observed_and_complete_bounds_collapse_to_run_quantiles(self):
        rows = [Observation(STEADY, metrics_ms={"peer": v}) for v in [0.25] + [0] * 19]
        result = report(rows, [True] * 20)
        self.assertEqual(result["sample_count"], 20)
        self.assertEqual(result["missing_count"], 0)
        canonical = summarize_run(rows, **WINDOW)["metrics"]["peer"]
        for name, expected in (("p95", 0), ("p99", 0.25)):
            bounds = result["quantiles"][name]
            self.assertEqual(bounds["observed_ms"], canonical[f"{name}_ms"])
            self.assertEqual((bounds["lower_ms"], bounds["upper_ms"]), (expected, expected))
            self.assertFalse(bounds["upper_unbounded"])

    def test_offer_time_and_eligibility_select_samples_independently_of_outcome(self):
        rows = (
            Observation(STEADY, STEADY, END, "success", {"render": 4, "peer": 900}),
            Observation(START, STEADY, END, "success", {"render": 1000}),
            Observation(STEADY, STEADY, END, "timeout", {"render": None}),
            Observation(STEADY, STEADY, END, "loss"),
            Observation(STEADY, STEADY, END, "conflict", {"render": 800}),
            Observation(STEADY, STEADY, END, "rejection"),
            Observation(STEADY, STEADY, END, "throttle", {"render": 7}),
            Observation(END, END),
            Observation(END),
        )
        flags = (True, True, True, True, False, False, True, True, False)
        result = report(rows, flags, metric="render")
        self.assertEqual(result["metric"], "render")
        self.assertEqual(result["offered"], 8)
        self.assertEqual((result["started"], result["completed"]), (7, 6))
        self.assertEqual((result["outstanding"], result["not_started"]), (1, 1))
        self.assertEqual(result["outcomes"], {
            "success": 1, "timeout": 1, "loss": 1, "conflict": 1, "rejection": 1, "throttle": 1,
        })
        self.assertEqual((result["eligible_count"], result["ineligible_count"]), (5, 3))
        self.assertEqual((result["sample_count"], result["missing_count"]), (2, 3))
        self.assertEqual(result["quantiles"]["p95"]["observed_ms"], 7)
        self.assertEqual(result["quantiles"]["p99"]["lower_ms"], 7)
        self.assertEqual(report(rows[::-1], flags[::-1], "render"), result)

    def test_bad_measurements_are_rejected_even_when_excluded(self):
        for value in (-1, True, "0", float("nan"), float("inf"), float("-inf"), 10**400):
            for stamp, eligible in ((STEADY, True), (START, True), (END, False)):
                with self.subTest(value=value, stamp=stamp, eligible=eligible):
                    with self.assertRaises(ValueError):
                        report([Observation(stamp, metrics_ms={"peer": value})], [eligible])

    def test_invalid_run_rows_and_unselected_metrics_are_rejected(self):
        for row in (
            None, Observation(None), Observation(START.replace(tzinfo=None)),
            Observation(STEADY, START), Observation(START, completed_at=END),
            Observation(END, outcome="unknown"), Observation(STEADY, metrics_ms=[]),
            Observation(START, metrics_ms={"other": -1}),
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                report([row], [True])
        with self.assertRaises(ValueError):
            summarize_latency_bounds([], [], metric="peer", run_started_at=STEADY,
                                     warmup_ended_at=START, run_ended_at=END)

    def test_eligibility_must_cover_every_offer_including_warmup(self):
        rows = [Observation(START), Observation(STEADY)]
        for flags in (None, "01", [True], [True] * 3, [1, True], [False, None]):
            with self.subTest(flags=flags), self.assertRaises(ValueError):
                report(rows, flags)
        for metric in ("", "  ", None, 1):
            with self.subTest(metric=metric), self.assertRaises(ValueError):
                report(rows, [True, True], metric)

    def test_rejects_unbounded_or_oversized_input(self):
        with self.assertRaises(ValueError):
            report(iter([Observation(STEADY)]), [True])
        with self.assertRaisesRegex(ValueError, "bounded"):
            report([Observation(STEADY)] * 1_000_001, [True] * 1_000_001)


if __name__ == "__main__":
    unittest.main()
