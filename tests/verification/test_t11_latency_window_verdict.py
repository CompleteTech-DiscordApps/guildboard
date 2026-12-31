"""Synthetic GB-T11.S1 latency window examples."""

import unittest
from dataclasses import replace

from scripts.verification.t11_histogram_bounds import QuantileInterval
from scripts.verification.t11_latency_window_verdict import (
    LatencyWindow,
    evaluate_t11_latency_windows_v1,
)


def window(index=0, **changes):
    start = index * 300_000
    base = LatencyWindow(
        deployment="fixture", profile="pilot", journey="board_open", cohort="cold",
        start_utc_ms=start, end_utc_ms=start + 300_000,
        closed=True, complete=True, in_profile=True,
        buckets_ms=(3000, 5000), counts=(94, 98), total=100, expected_count=100,
    )
    return replace(base, **changes)


def evaluate(*rows):
    return evaluate_t11_latency_windows_v1(rows, minimum_p95=100, minimum_p99=100)


class LatencyWindowTests(unittest.TestCase):
    def test_trial_limits_are_inclusive_for_each_applicable_cohort(self):
        for journey, cohort, limits in (
            ("board_open", "cold", (3000, 5000)),
            ("board_open", "warm", (3000, 5000)),
            ("peer_echo", "collaborative", (250, 500)),
        ):
            with self.subTest(journey=journey, cohort=cohort):
                first = window(journey=journey, cohort=cohort, buckets_ms=limits,
                               counts=(95, 99))
                second = replace(window(1), journey=journey, cohort=cohort,
                                 buckets_ms=limits)
                at, above = evaluate(first, second)
                self.assertEqual((at.p95.trial_limit_ms, at.p99.trial_limit_ms), limits)
                self.assertEqual(at.p95.interval, QuantileInterval(95, 100, 0, limits[0]))
                self.assertEqual(at.p99.interval,
                                 QuantileInterval(99, 100, limits[0] + 1, limits[1]))
                for result in (at.p95, at.p99):
                    self.assertEqual(result.verdict, "definitely_within")
                for result in (above.p95, above.p99):
                    self.assertEqual(result.verdict, "definitely_over")
                    self.assertFalse(result.sustained_breach)

    def test_fractional_ranks_round_up_to_one_millisecond_over_each_limit(self):
        row, = evaluate(window(buckets_ms=(3000, 3001, 5000, 5001),
                               counts=(95, 96, 99, 100), total=101, expected_count=101))
        self.assertEqual(row.p95.interval, QuantileInterval(96, 101, 3001, 3001))
        self.assertEqual(row.p99.interval, QuantileInterval(100, 101, 5001, 5001))
        self.assertEqual(row.p95.verdict, "definitely_over")
        self.assertEqual(row.p99.verdict, "definitely_over")

    def test_overflow_can_prove_one_limit_and_straddle_another(self):
        row, = evaluate(window(buckets_ms=(3000,), counts=(94,)))
        self.assertEqual(row.p95.interval, QuantileInterval(95, 100, 3001, None))
        self.assertEqual(row.p95.verdict, "definitely_over")
        self.assertEqual(row.p99.interval, QuantileInterval(99, 100, 3001, None))
        self.assertEqual(row.p99.verdict, "indeterminate")

    def test_straddling_bucket_breaks_only_the_affected_streak(self):
        rows = [window(i, buckets_ms=(2999, 4000, 5000), counts=(94, n, 98))
                for i, n in enumerate((94, 95, 94, 94))]
        results = evaluate(*rows)
        self.assertEqual(results[1].p95.interval, QuantileInterval(95, 100, 3000, 4000))
        self.assertEqual(results[1].p95.verdict, "indeterminate")
        self.assertEqual([r.p95.sustained_breach for r in results], [False, False, False, True])
        self.assertEqual([r.p99.sustained_breach for r in results], [False, True, True, True])

    def test_different_percentiles_cannot_combine(self):
        first, second, third = evaluate(window(counts=(94, 99)), window(1, counts=(95, 98)),
                                        window(2, counts=(95, 98)))
        self.assertEqual(first.p95.verdict, "definitely_over")
        self.assertEqual(second.p95.verdict, "definitely_within")
        self.assertFalse(second.p95.sustained_breach)
        self.assertFalse(second.p99.sustained_breach)
        self.assertTrue(third.p99.sustained_breach)

    def test_each_percentile_requires_its_own_explicit_positive_minimum(self):
        rows = [window(), window(1)]
        result = evaluate_t11_latency_windows_v1(rows, minimum_p95=100, minimum_p99=101)[1]
        self.assertTrue(result.p95.sustained_breach)
        self.assertEqual(result.p99.verdict, "insufficient_evidence")
        self.assertFalse(result.p99.sustained_breach)
        with self.assertRaises(TypeError):
            evaluate_t11_latency_windows_v1(rows)
        for bad in (True, 0, -1, 2**53, 1.5, None):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                evaluate_t11_latency_windows_v1(rows, minimum_p95=bad, minimum_p99=100)
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                evaluate_t11_latency_windows_v1(rows, minimum_p95=100, minimum_p99=bad)

    def test_ineligible_windows_neither_trigger_nor_bridge_breaches(self):
        for changes in (
            dict(closed=False), dict(complete=False), dict(in_profile=False),
            dict(expected_count=101), dict(total=99, expected_count=99),
            dict(total=0, expected_count=0, counts=(0, 0)),
        ):
            with self.subTest(changes=changes):
                _, middle, last = evaluate(window(), window(1, **changes), window(2))
                for result in (middle.p95, middle.p99):
                    self.assertEqual(result.verdict, "insufficient_evidence")
                    self.assertFalse(result.sustained_breach)
                self.assertFalse(last.p95.sustained_breach)
                self.assertFalse(last.p99.sustained_breach)

    def test_gaps_and_replays_do_not_add_windows(self):
        rows = [window(3), window(0), window(2), window(0)]
        results = evaluate(*rows)
        self.assertEqual([r.window for r in results], [window(), window(2), window(3)])
        self.assertEqual([r.p95.sustained_breach for r in results], [False, False, True])
        self.assertEqual(results, evaluate(*reversed(rows)))
        self.assertEqual(evaluate(), ())

    def test_conflicting_replays_reject_the_batch_in_either_order(self):
        for other in (window(counts=(93, 98)), window(complete=False), window(closed=False),
                      window(expected_count=101), window(buckets_ms=(2999, 5000))):
            for pair in ((window(), other), (other, window())):
                with self.subTest(pair=pair), self.assertRaises(ValueError):
                    evaluate(*pair, window(1))

    def test_interleaved_profiles_deployments_and_journeys_are_independent(self):
        peer = dict(journey="peer_echo", cohort="collaborative", buckets_ms=(250, 500))
        rows = [window(), window(1, profile="other"), window(1, deployment="other"),
                window(1, **peer), window(2, **peer), window(2)]
        results = evaluate(*rows)
        self.assertEqual(len(results), len(rows))
        self.assertEqual([r.window for r in results if r.p95.sustained_breach], [rows[4]])
        self.assertEqual([r.window for r in results if r.p99.sustained_breach], [rows[4]])

    def test_alternating_cold_and_warm_failures_do_not_sustain(self):
        rows = [window(i, cohort=cohort, counts=(94, 98) if i % 2 == j else (95, 99))
                for i in range(4) for j, cohort in enumerate(("cold", "warm"))]
        results = evaluate(*rows)
        self.assertEqual(len(results), 8)
        self.assertFalse(any(r.p95.sustained_breach or r.p99.sustained_breach for r in results))

    def test_invalid_scope_time_or_observations_reject_the_batch(self):
        for changes in (
            dict(journey="durable_receipt"), dict(cohort="collaborative"),
            dict(journey="peer_echo", cohort="solo"), dict(journey="peer_echo", cohort="unknown"),
            dict(profile=""), dict(deployment=None), dict(profile="x" * 129),
            dict(start_utc_ms=-300_000, end_utc_ms=0), dict(start_utc_ms=False),
            dict(start_utc_ms=1, end_utc_ms=300_001), dict(end_utc_ms=299_999),
            dict(end_utc_ms=300_000.0), dict(closed=1), dict(complete=1), dict(in_profile=1),
            dict(expected_count=99), dict(expected_count=True), dict(total=100.0),
            dict(counts=(98, 94)), dict(counts=(94, 101)), dict(counts=(94,)),
            dict(counts=(94.0, 98)), dict(counts=[94, 98]),
            dict(buckets_ms=(3000.0, 5000)), dict(buckets_ms=(3000, 3000)),
            dict(complete=False, counts=(True, 98)),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                evaluate(window(), window(**changes))

    def test_rejects_layout_drift_within_a_series_and_unbounded_batches(self):
        with self.assertRaises(ValueError):
            evaluate(window(), window(1, buckets_ms=(250, 500)))
        with self.assertRaises(ValueError):
            evaluate_t11_latency_windows_v1([window()] * 10_001, minimum_p95=1, minimum_p99=1)


if __name__ == "__main__":
    unittest.main()
