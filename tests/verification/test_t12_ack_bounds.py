"""Focused synthetic sensitivity tests for T12 send-to-durable-ACK bounds."""

import unittest

from scripts.verification.t12_ack_bounds import evaluate_ack_bounds


def baseline(*, thresholds=None, qualified=True):
    return {
        "run_id": "baseline-synthetic-1",
        "qualified": qualified,
        "candidate_thresholds_ms": thresholds or {"p95": 250, "p99": 750},
    }


def ack(index, milliseconds):
    return {"attempt_id": f"a{index}", "outcome": "acknowledged", "ack_ms": milliseconds}


def timeout(index, milliseconds):
    return {"attempt_id": f"a{index}", "outcome": "timeout", "waited_ms": milliseconds}


def loss(index, milliseconds):
    return {"attempt_id": f"a{index}", "outcome": "loss", "waited_ms": milliseconds}


class AckBoundsTests(unittest.TestCase):
    def evaluate(self, attempts, *, thresholds=None):
        return evaluate_ack_bounds(baseline(thresholds=thresholds), attempts)

    def test_nearest_rank_p95_boundary_uses_nineteenth_of_twenty(self):
        attempts = [ack(index, 10) for index in range(1, 19)]
        attempts.extend((ack(19, 95), ack(20, 200)))

        result = self.evaluate(attempts, thresholds={"p95": 95, "p99": 95})

        self.assertEqual(result["quantiles"]["p95"]["rank"], 19)
        self.assertEqual(result["quantiles"]["p95"]["lower_ms"], 95)
        self.assertEqual(result["quantiles"]["p95"]["upper_ms"], 95)
        self.assertEqual(result["quantiles"]["p95"]["status"], "definitely_met")
        self.assertEqual(result["quantiles"]["p99"]["rank"], 20)
        self.assertEqual(result["quantiles"]["p99"]["lower_ms"], 200)
        self.assertEqual(result["quantiles"]["p99"]["status"], "definitely_exceeded")

    def test_nearest_rank_p99_boundary_uses_ninety_ninth_of_one_hundred(self):
        attempts = [ack(index, 10) for index in range(1, 99)]
        attempts.extend((ack(99, 99), ack(100, 100)))

        result = self.evaluate(attempts, thresholds={"p95": 99, "p99": 99})

        self.assertEqual(result["quantiles"]["p95"]["rank"], 95)
        self.assertEqual(result["quantiles"]["p95"]["lower_ms"], 10)
        self.assertEqual(result["quantiles"]["p99"]["rank"], 99)
        self.assertEqual(result["quantiles"]["p99"]["lower_ms"], 99)
        self.assertEqual(result["quantiles"]["p99"]["upper_ms"], 99)
        self.assertEqual(result["quantiles"]["p99"]["status"], "definitely_met")

    def test_all_responses_lost_keeps_denominator_and_unknown_upper_bounds(self):
        result = self.evaluate([loss(index, index) for index in range(1, 21)])

        self.assertEqual(result["eligible_new_commands"], 20)
        self.assertEqual(result["counts"]["loss"], 20)
        self.assertEqual(result["counts"]["acknowledged"], 0)
        for percentile in ("p95", "p99"):
            self.assertIsNone(result["quantiles"][percentile]["upper_ms"])
            self.assertEqual(result["quantiles"][percentile]["status"], "unresolved")

    def test_equal_ack_timestamps_keep_exact_nearest_rank_bounds(self):
        result = self.evaluate([ack(index, 42) for index in range(1, 101)])

        for percentile in ("p95", "p99"):
            self.assertEqual(result["quantiles"][percentile]["lower_ms"], 42)
            self.assertEqual(result["quantiles"][percentile]["upper_ms"], 42)
            self.assertEqual(result["quantiles"][percentile]["status"], "definitely_met")

    def test_fast_success_subset_cannot_hide_many_censored_omissions(self):
        attempts = [ack(1, 1)] + [timeout(index, 100) for index in range(2, 21)]

        result = self.evaluate(attempts, thresholds={"p95": 50, "p99": 50})

        self.assertEqual(result["eligible_new_commands"], 20)
        self.assertEqual(result["counts"]["acknowledged"], 1)
        self.assertEqual(result["counts"]["timeout"], 19)
        self.assertEqual(result["quantiles"]["p95"]["lower_ms"], 100)
        self.assertIsNone(result["quantiles"]["p95"]["upper_ms"])
        self.assertEqual(result["quantiles"]["p95"]["status"], "definitely_exceeded")

    def test_conflicts_declines_and_retries_are_separate_from_denominator(self):
        attempts = [ack(1, 20), timeout(2, 100)]
        attempts += [
            {"attempt_id": "c", "outcome": "conflict"},
            {"attempt_id": "d", "outcome": "decline"},
            {"attempt_id": "r", "outcome": "retry"},
        ]

        result = self.evaluate(attempts)

        self.assertEqual(result["eligible_new_commands"], 2)
        self.assertEqual(result["counts"]["conflict"], 1)
        self.assertEqual(result["counts"]["decline"], 1)
        self.assertEqual(result["counts"]["retry"], 1)

    def test_invalid_censored_waits_are_refused(self):
        for value in (None, True, -1, float("nan"), float("inf"), "5"):
            with self.subTest(waited_ms=value):
                row = {"attempt_id": "bad", "outcome": "timeout", "waited_ms": value}
                with self.assertRaises(ValueError):
                    self.evaluate([row])

        with self.assertRaises(ValueError):
            self.evaluate([{"attempt_id": "bad", "outcome": "loss"}])

    def test_invalid_ack_times_and_unqualified_baseline_are_refused(self):
        for value in (True, -0.1, float("nan"), float("inf"), "20"):
            with self.subTest(ack_ms=value):
                with self.assertRaises(ValueError):
                    self.evaluate([ack(1, value)])

        with self.assertRaises(ValueError):
            evaluate_ack_bounds(baseline(qualified=False), [ack(1, 5)])

    def test_duplicate_ids_bad_outcome_and_empty_population_are_refused(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.evaluate([ack(1, 10), ack(1, 20)])
        with self.assertRaises(ValueError):
            self.evaluate([{"attempt_id": "x", "outcome": "other"}])
        with self.assertRaises(ValueError):
            self.evaluate([])

    def test_population_limit_and_threshold_validation(self):
        with self.assertRaises(ValueError):
            self.evaluate([ack(1, 1)] * 1_000_001)
        with self.assertRaises(ValueError):
            self.evaluate([ack(1, 1)], thresholds={"p95": True, "p99": 1})


if __name__ == "__main__":
    unittest.main()
