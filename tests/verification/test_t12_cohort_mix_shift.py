"""Focused synthetic cohort-mix comparisons for GB-T12.04.01.T1 (#413)."""

import unittest
from fractions import Fraction

from scripts.verification.t12_cohort_mix_shift import (
    CohortObservation,
    MAX_OBSERVATIONS,
    compare_cohort_mix,
)


def row(cohort, latency, *, outcome="success"):
    metrics = {} if latency is ... else {"ack": latency}
    return CohortObservation(cohort_key=cohort, outcome=outcome, metrics_ms=metrics)


class CohortMixShiftTests(unittest.TestCase):
    def compare(self, reference, candidate, weights, *, bound=50):
        return compare_cohort_mix(
            reference,
            candidate,
            metric="ack",
            time_bound_ms=bound,
            reference_mix=weights,
        )

    def test_mix_shift_masks_regression_in_each_cohort(self):
        reference = [row("fast", 10)] + [row("slow", 40) for _ in range(9)]
        candidate = [row("fast", 20) for _ in range(19)] + [row("slow", 60)]

        result = self.compare(reference, candidate, {"fast": 1, "slow": 9})

        # Pooled nearest-rank p95 improves because the candidate mix shifted.
        self.assertLess(result["candidate"]["metrics"]["ack"]["p95_ms"],
                        result["reference"]["metrics"]["ack"]["p95_ms"])
        # Both subgroups regressed, while only the slow subgroup crossed the bound.
        for cohort in ("fast", "slow"):
            self.assertGreater(
                result["cohorts"][cohort]["candidate"]["metrics"]["ack"]["p95_ms"],
                result["cohorts"][cohort]["reference"]["metrics"]["ack"]["p95_ms"],
            )
        self.assertEqual(result["reference_mix"]["within_bound_fraction"], Fraction(1, 1))
        self.assertEqual(result["candidate_mix"]["within_bound_fraction"], Fraction(1, 10))

    def test_tied_values_keep_nearest_rank_and_exact_boundary_is_included(self):
        rows = [row("one", value) for value in (5, 5, 5, 9)]
        result = self.compare(rows, rows, {"one": 4}, bound=5)
        summary = result["cohorts"]["one"]["reference"]["metrics"]["ack"]
        self.assertEqual(summary["p95_ms"], 9)
        self.assertEqual(summary["p99_ms"], 9)
        self.assertEqual(result["reference_mix"]["within_bound_fraction"], Fraction(3, 4))

    def test_zero_samples_return_empty_percentiles_and_no_fraction(self):
        result = self.compare([], [], {"empty": 1})
        self.assertEqual(result["candidate"]["offered"], 0)
        self.assertEqual(result["candidate"]["metrics"]["ack"]["sample_count"], 0)
        self.assertIsNone(result["candidate"]["metrics"]["ack"]["p95_ms"])
        self.assertIsNone(result["reference_mix"]["within_bound_fraction"])
        self.assertFalse(result["reference_mix"]["coverage"]["sufficient"])

    def test_common_mix_uses_integer_weights_despite_different_trial_mix(self):
        reference = [row("a", 10) for _ in range(9)] + [row("b", 100)]
        candidate = [row("a", 100)] + [row("b", 10) for _ in range(9)]
        result = self.compare(reference, candidate, {"a": 1, "b": 3})
        self.assertEqual(result["reference"]["cohort_counts"], {"a": 9, "b": 1})
        self.assertEqual(result["candidate"]["cohort_counts"], {"a": 1, "b": 9})
        self.assertEqual(result["reference_mix"]["within_bound_fraction"], Fraction(1, 4))
        self.assertEqual(result["candidate_mix"]["within_bound_fraction"], Fraction(3, 4))
        self.assertIsInstance(result["candidate_mix"]["within_bound_fraction"], Fraction)

    def test_incomplete_attempts_count_as_offered_and_missing_metrics_are_visible(self):
        rows = [
            row("a", 10),
            row("a", None, outcome="timeout"),
            row("a", ... , outcome=None),
        ]
        result = self.compare(rows, rows, {"a": 1}, bound=20)
        summary = result["cohorts"]["a"]["reference"]
        self.assertEqual(summary["offered"], 3)
        self.assertEqual(summary["success_count"], 1)
        self.assertEqual(summary["metrics"]["ack"]["sample_count"], 1)
        self.assertEqual(summary["metrics"]["ack"]["missing_count"], 2)
        self.assertEqual(result["reference_mix"]["within_bound_fraction"], Fraction(1, 3))

    def test_absent_cohort_and_no_success_measurement_make_coverage_insufficient(self):
        reference = [row("a", 10), row("b", 15)]
        candidate = [row("a", ..., outcome="success")]
        result = self.compare(reference, candidate, {"a": 1, "b": 1})
        coverage = result["candidate_mix"]["coverage"]
        self.assertFalse(coverage["sufficient"])
        self.assertIn("b", coverage["absent_cohorts"])
        self.assertIn("a", coverage["missing_metric_cohorts"])
        self.assertIsNone(result["candidate_mix"]["within_bound_fraction"])

    def test_unknown_or_missing_cohort_key_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "cohort"):
            self.compare([row("other", 10)], [row("a", 10)], {"a": 1})
        invalid = CohortObservation(cohort_key="", outcome="success", metrics_ms={"ack": 10})
        with self.assertRaisesRegex(ValueError, "cohort"):
            self.compare([invalid], [row("a", 10)], {"a": 1})

    def test_invalid_bounds_and_weights_are_rejected(self):
        rows = [row("a", 10)]
        for weights in ({"a": 0}, {"a": -1}, {}):
            with self.subTest(weights=weights), self.assertRaises(ValueError):
                self.compare(rows, rows, weights)
        for bound in (-1, float("inf"), True):
            with self.subTest(bound=bound), self.assertRaises(ValueError):
                self.compare(rows, rows, {"a": 1}, bound=bound)

    def test_observation_sets_are_bounded(self):
        rows = [row("a", 10)] * (MAX_OBSERVATIONS + 1)
        with self.assertRaisesRegex(ValueError, "oversized"):
            self.compare(rows, [], {"a": 1})


if __name__ == "__main__":
    unittest.main()
