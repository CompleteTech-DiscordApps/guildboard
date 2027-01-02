import unittest

from scripts.verification.t11_monthly_journeys import (
    DAY_MS,
    MONTH_MS,
    JourneyWindow,
    evaluate_monthly_journeys,
)


END = 40 * DAY_MS
START = END - MONTH_MS


def window(start, end, good, bad=0, *, profile="synthetic", journey="edit",
           unknown=0, unknown_eligibility=0, coverage_complete=True, closed=True):
    return JourneyWindow(start, end, profile, journey, good, bad, unknown,
                         unknown_eligibility, coverage_complete, closed)


def evaluate(rows, *, at=END, minimum=1):
    return evaluate_monthly_journeys(rows, evaluated_at_ms=at, minimum_volume=minimum)


class MonthlyJourneyReportsTest(unittest.TestCase):
    def test_exact_half_percent_boundary_meets_candidate(self):
        row = window(START, END, 199, 1)
        report, = evaluate([row])
        self.assertTrue(report["target_met"])
        self.assertEqual(report["bad_attempt_allowance"], 1)
        self.assertEqual(report["remaining_bad_attempt_allowance"], 0)

    def test_single_excess_failure_breaches_exact_boundary(self):
        report, = evaluate([window(START, END, 199, 2)])
        self.assertFalse(report["target_met"])
        self.assertEqual(report["bad_attempt_allowance"], 1)
        self.assertEqual(report["remaining_bad_attempt_allowance"], -1)

    def test_uneven_traffic_is_weighted_by_actual_attempt_counts(self):
        split = START + 10 * DAY_MS
        report, = evaluate([
            window(START, split, 99),
            window(split, END, 990, 10),
        ])
        # 1089/1099 is below 99.5%; averaging 100% and 99% would be misleading.
        self.assertEqual(report["eligible"], 1099)
        self.assertEqual(report["good"], 1089)
        self.assertFalse(report["target_met"])

    def test_unknown_outcomes_and_unknown_eligibility_are_disclosed(self):
        report, = evaluate([window(START, END, 199, unknown=1,
                                   unknown_eligibility=3)])
        self.assertEqual(report["eligible"], 200)
        self.assertEqual(report["unknown_outcomes"], 1)
        self.assertEqual(report["unknown_eligibility"], 3)
        self.assertEqual(report["remaining_bad_attempt_allowance"], 0)
        self.assertEqual(report["lower_bound_good_per_mille"], 995)
        self.assertEqual(report["upper_bound_good_per_mille"], 1000)
        self.assertFalse(report["target_met"])

    def test_unknown_outcomes_consume_remaining_bad_attempt_allowance(self):
        report, = evaluate([window(START, END, 190, unknown=10)])
        self.assertEqual(report["eligible"], 200)
        self.assertEqual(report["bad_attempt_allowance"], 1)
        self.assertEqual(report["remaining_bad_attempt_allowance"], -9)
        self.assertFalse(report["target_met"])

    def test_missing_interval_prevents_target_verdict(self):
        gap_start = START + 15 * DAY_MS
        gap_end = gap_start + DAY_MS
        report, = evaluate([
            window(START, gap_start, 100),
            window(gap_end, END, 100),
        ])
        self.assertFalse(report["coverage_complete"])
        self.assertFalse(report["target_met"])

    def test_gap_ages_out_after_midnight_and_full_interval_recovers(self):
        old_end = START + DAY_MS
        at = END + DAY_MS
        new_start = at - MONTH_MS
        report, = evaluate([
            # Old gap is outside the new rolling interval.
            window(START, old_end, 40, coverage_complete=False),
            window(new_start, at, 200),
        ], at=at)
        self.assertTrue(report["coverage_complete"])
        self.assertTrue(report["target_met"])
        self.assertEqual(report["interval_start_ms"], new_start)

    def test_midnight_boundary_evicts_attempts_at_exact_cutoff(self):
        at = END + DAY_MS
        start = at - MONTH_MS
        report, = evaluate([
            window(START, start, 0, 100),
            window(start, at, 200),
        ], at=at)
        self.assertTrue(report["target_met"])
        self.assertEqual(report["eligible"], 200)

    def test_window_straddling_rolling_start_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "align with the rolling start"):
            evaluate([window(START - DAY_MS, END, 200)])

    def test_minimum_volume_and_closed_interval_are_required(self):
        low, = evaluate([window(START, END, 199, 1)], minimum=201)
        self.assertFalse(low["enough_volume"])
        self.assertFalse(low["target_met"])
        open_row, = evaluate([window(START, END, 200, closed=False)])
        self.assertFalse(open_row["coverage_complete"])
        self.assertFalse(open_row["target_met"])

    def test_profiles_and_journeys_are_reported_independently(self):
        reports = evaluate([
            window(START, END, 200, profile="cold", journey="board_open"),
            window(START, END, 199, 1, profile="warm", journey="edit"),
        ])
        self.assertEqual([(r["profile"], r["journey"]) for r in reports],
                         [("cold", "board_open"), ("warm", "edit")])

    def test_missing_mapping_minimum_keeps_observed_series_unmet(self):
        row = window(START, END, 200, profile="warm", journey="edit")
        report, = evaluate_monthly_journeys(
            [row], evaluated_at_ms=END,
            minimum_volume={("cold", "board_open"): 1000},
        )
        self.assertIsNone(report["minimum_volume"])
        self.assertFalse(report["enough_volume"])
        self.assertFalse(report["target_met"])

    def test_empty_mapping_does_not_invent_a_zero_minimum(self):
        row = window(START, END, 200)
        report, = evaluate_monthly_journeys(
            [row], evaluated_at_ms=END, minimum_volume={},
        )
        self.assertIsNone(report["minimum_volume"])
        self.assertFalse(report["enough_volume"])
        self.assertFalse(report["target_met"])

    def test_invalid_counts_and_bad_minimum_are_rejected(self):
        with self.assertRaises(ValueError):
            evaluate([window(START, END, True)])
        with self.assertRaises(ValueError):
            evaluate([window(START, END, 1)], minimum=-1)


if __name__ == "__main__":
    unittest.main()
