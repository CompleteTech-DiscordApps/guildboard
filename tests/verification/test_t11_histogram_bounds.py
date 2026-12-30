import unittest

from scripts.verification.t11_histogram_bounds import (
    QuantileInterval,
    classify,
    quantile_interval,
)


class HistogramBoundsTest(unittest.TestCase):
    def test_empty_histogram_has_no_quantile(self):
        self.assertIsNone(quantile_interval([10, 20], [0, 0], 0, 0.95))
        self.assertIsNone(classify(None, 10))

    def test_repeated_cumulative_counts_skip_empty_buckets(self):
        result = quantile_interval([5, 10, 20, 40], [2, 2, 4, 4], 4, 0.75)
        self.assertEqual(result, QuantileInterval(3, 4, 11, 20))

    def test_inclusive_bucket_boundaries_and_threshold_classification(self):
        interval = quantile_interval([10, 20], [2, 4], 4, 0.5)
        self.assertEqual(interval, QuantileInterval(2, 4, 0, 10))
        self.assertEqual(classify(interval, 10), "definitely_within")
        self.assertEqual(classify(interval, 0), "indeterminate")
        self.assertEqual(classify(interval, 19), "definitely_within")

        above = quantile_interval([10, 20], [0, 4], 4, 0.5)
        self.assertEqual(above, QuantileInterval(2, 4, 11, 20))
        self.assertEqual(classify(above, 10), "definitely_above")
        self.assertEqual(classify(above, 15), "indeterminate")

    def test_total_larger_than_last_count_keeps_upper_bound_unbounded(self):
        interval = quantile_interval([10, 20], [1, 2], 5, 0.8)
        self.assertEqual(interval, QuantileInterval(4, 5, 21, None))
        self.assertEqual(classify(interval, 20), "definitely_above")
        self.assertEqual(classify(interval, 1000), "indeterminate")

    def test_rejects_nonmonotone_or_inconsistent_histograms(self):
        bad = (
            ([10, 20], [2, 1], 2),
            ([10, 20], [1, 3], 2),
            ([10, 10], [1, 1], 1),
            ([10, 20], [1], 1),
            ([10, 20], [0, 0], -1),
            ([10, 20], [True, 1], 1),
        )
        for buckets, counts, total in bad:
            with self.subTest(buckets=buckets, counts=counts, total=total):
                with self.assertRaises(ValueError):
                    quantile_interval(buckets, counts, total, 0.5)

    def test_large_counts_use_exact_nearest_rank_arithmetic(self):
        total = 2**53 - 1
        result = quantile_interval([100], [total], total, 0.5)
        self.assertEqual(result.rank, 2**52)
        self.assertEqual(result.lower_ms, 0)
        self.assertEqual(result.upper_ms, 100)

    def test_raw_synthetic_samples_are_contained_by_returned_intervals(self):
        samples = [0, 1, 4, 5, 5, 9, 10, 11, 19, 20, 21, 80]
        buckets = [0, 5, 10, 20]
        counts = [sum(sample <= bound for sample in samples) for bound in buckets]
        ordered = sorted(samples)

        for percentile in (0.01, 0.25, 0.5, 0.75, 0.95, 1):
            with self.subTest(percentile=percentile):
                interval = quantile_interval(buckets, counts, len(samples), percentile)
                observed = ordered[interval.rank - 1]
                self.assertGreaterEqual(observed, interval.lower_ms)
                if interval.upper_ms is not None:
                    self.assertLessEqual(observed, interval.upper_ms)

    def test_invalid_percentiles_and_thresholds_are_rejected(self):
        for percentile in (0, -0.1, 1.01, float("nan"), float("inf"), True):
            with self.subTest(percentile=percentile), self.assertRaises(ValueError):
                quantile_interval([10], [1], 1, percentile)
        interval = quantile_interval([10], [1], 1, 0.5)
        for threshold in (-1, True, 1.5):
            with self.subTest(threshold=threshold), self.assertRaises(ValueError):
                classify(interval, threshold)


if __name__ == "__main__":
    unittest.main()
