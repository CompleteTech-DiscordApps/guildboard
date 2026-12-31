import sys
import unittest
from fractions import Fraction
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_eligibility_intervals import evaluate_t11_eligibility_interval_v1


class T11EligibilityIntervalsTests(unittest.TestCase):
    def evaluate(self, **changes):
        values = {
            "good": 8,
            "bad": 1,
            "eligible_unknown": 1,
            "unknown_eligibility": 2,
            "exclusions": {"authorization_denied": 1, "out_of_profile": 1},
            "eligible_total": 10,
            "total_attempts": 14,
            "objective_numerator": 4,
            "objective_denominator": 5,
        }
        values.update(changes)
        return evaluate_t11_eligibility_interval_v1(**values)

    def test_known_eligible_rate_interval_and_unknown_eligibility_sensitivity(self):
        result = self.evaluate()
        self.assertEqual(result["known_eligible_rate_interval"],
                         (Fraction(4, 5), Fraction(9, 10)))
        self.assertEqual(result["unknown_eligibility_if_failures"]["rate"],
                         Fraction(2, 3))
        self.assertEqual(result["unknown_eligibility_if_successes"]["rate"],
                         Fraction(5, 6))
        self.assertTrue(result["unknown_eligibility_could_change_objective_comparison"])
        self.assertFalse(result["pass"])

    def test_exact_objective_equality_meets_objective_but_missing_coverage_blocks_pass(self):
        result = self.evaluate(good=4, bad=1, eligible_unknown=0,
                               unknown_eligibility=0, exclusions={},
                               eligible_total=5, total_attempts=5,
                               objective_numerator=4, objective_denominator=5)
        self.assertEqual(result["known_eligible_rate_interval"],
                         (Fraction(4, 5), Fraction(4, 5)))
        self.assertTrue(result["known_eligible_meets_objective"])
        self.assertTrue(result["pass"])

        incomplete = self.evaluate(good=4, bad=1, eligible_unknown=0,
                                   unknown_eligibility=1, exclusions={},
                                   eligible_total=5, total_attempts=6,
                                   objective_numerator=4, objective_denominator=5)
        self.assertTrue(incomplete["known_eligible_meets_objective"])
        self.assertFalse(incomplete["pass"])

    def test_zero_eligible_is_undefined_and_distinct_from_zero_good(self):
        empty = self.evaluate(good=0, bad=0, eligible_unknown=0,
                              unknown_eligibility=0, exclusions={"authorization_denied": 3},
                              eligible_total=0, total_attempts=3)
        self.assertIsNone(empty["known_eligible_rate_interval"])
        self.assertIsNone(empty["known_eligible_meets_objective"])
        self.assertFalse(empty["pass"])

        zero_good = self.evaluate(good=0, bad=4, eligible_unknown=0,
                                  unknown_eligibility=0, exclusions={},
                                  eligible_total=4, total_attempts=4)
        self.assertEqual(zero_good["known_eligible_rate_interval"],
                         (Fraction(0, 1), Fraction(0, 1)))
        self.assertFalse(zero_good["known_eligible_meets_objective"])

    def test_large_counts_use_exact_integer_arithmetic(self):
        count = 10**120
        result = self.evaluate(good=count - 1, bad=1, eligible_unknown=0,
                               unknown_eligibility=0, exclusions={},
                               eligible_total=count, total_attempts=count,
                               objective_numerator=count - 1,
                               objective_denominator=count)
        self.assertEqual(result["known_eligible_rate_interval"],
                         (Fraction(count - 1, count), Fraction(count - 1, count)))
        self.assertTrue(result["pass"])

    def test_exclusions_are_separate_and_dependency_failures_before_authorization_are_unknown_eligibility(self):
        result = self.evaluate(good=0, bad=0, eligible_unknown=0,
                               unknown_eligibility=6, exclusions={},
                               eligible_total=0, total_attempts=6)
        self.assertEqual(result["excluded_total"], 0)
        self.assertIsNone(result["known_eligible_rate_interval"])
        self.assertEqual(result["unknown_eligibility_if_failures"]["rate"], Fraction(0, 1))
        self.assertEqual(result["unknown_eligibility_if_successes"]["rate"], Fraction(1, 1))
        self.assertFalse(result["pass"])

    def test_contradictory_totals_and_invalid_counts_are_rejected(self):
        for changes in (
            {"eligible_total": 9},
            {"total_attempts": 13},
            {"good": True},
            {"exclusions": {"authorization_denied": -1}},
            {"exclusions": {"": 1}},
            {"objective_denominator": 0},
            {"objective_numerator": 6, "objective_denominator": 5},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.evaluate(**changes)


if __name__ == "__main__":
    unittest.main()
