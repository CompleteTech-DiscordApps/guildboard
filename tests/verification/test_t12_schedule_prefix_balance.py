"""Focused prefix mix diagnostics for the offered schedule fixture."""

from fractions import Fraction
from itertools import islice
import unittest

from scripts.verification.t12_offered_schedule import Offer, offered_schedule
from scripts.verification.t12_schedule_prefix_balance import analyze_schedule_prefix


def offer(deadline, guild, board, operation, sequence=0):
    return Offer(deadline, guild, board, 0, sequence, operation, 1)


def overall(result):
    return result["overall"]


class SchedulePrefixBalanceTests(unittest.TestCase):
    def test_finally_balanced_mix_keeps_early_create_burst_extreme(self):
        offers = [offer(0, 0, 0, "create", 0), offer(0, 0, 0, "create", 1)]
        offers += [offer(1, 0, 0, "modify", 2), offer(1, 0, 0, "modify", 3)]
        result = analyze_schedule_prefix(
            offers, {"create": Fraction(1, 2), "modify": Fraction(1, 2)},
            max_offers=4, expected_offers=4,
        )
        report = overall(result)
        self.assertEqual(report["offered_count"], 4)
        self.assertTrue(result["complete"])
        self.assertEqual(report["max_positive"], {
            "operation": "create", "deviation": "1/2", "deadline_ns": 0,
        })
        self.assertEqual(report["operation_deviations"]["modify"]["max_negative"], {
            "deviation": "-1/2", "deadline_ns": 0,
        })

    def test_same_deadline_offers_are_one_permutation_independent_batch(self):
        offers = [offer(4, 0, 0, "create", 0), offer(4, 0, 0, "modify", 1)]
        weights = {"create": Fraction(1, 2), "modify": Fraction(1, 2)}
        first = analyze_schedule_prefix(offers, weights, max_offers=2)
        second = analyze_schedule_prefix(reversed(offers), weights, max_offers=2)
        self.assertEqual(overall(first), overall(second))
        self.assertIsNone(overall(first)["max_positive"])
        self.assertIsNone(overall(first)["max_negative"])

    def test_board_scope_uses_guild_and_board_pair_when_indices_repeat(self):
        offers = [offer(0, 0, 7, "create"), offer(0, 1, 7, "modify")]
        result = analyze_schedule_prefix(
            offers, {"create": Fraction(1, 2), "modify": Fraction(1, 2)}, max_offers=2,
        )
        boards = {(row["guild_index"], row["board_index"]): row for row in result["boards"]}
        self.assertEqual(set(boards), {(0, 7), (1, 7)})
        self.assertEqual(boards[0, 7]["max_positive"]["operation"], "create")
        self.assertEqual(boards[1, 7]["max_positive"]["operation"], "modify")

    def test_zero_weight_operations_are_reported_as_full_positive_deviation(self):
        result = analyze_schedule_prefix(
            [offer(0, 0, 0, "create")],
            {"modify": Fraction(1), "create": Fraction(0)}, max_offers=1,
        )
        self.assertEqual(overall(result)["operation_deviations"]["create"]["weight"], "0")
        self.assertEqual(overall(result)["operation_deviations"]["create"]["max_positive"], {
            "deviation": "1", "deadline_ns": 0,
        })

    def test_unknown_operations_are_visible_and_included_in_prefix_denominator(self):
        result = analyze_schedule_prefix(
            [offer(0, 2, 3, "unexpected")], {"modify": Fraction(1)}, max_offers=1,
        )
        self.assertEqual(overall(result)["unknown_operations"], {"unexpected": 1})
        self.assertEqual(overall(result)["operation_deviations"]["modify"]["max_negative"]["deviation"], "-1")

    def test_profile_stream_prefix_is_bounded_and_marked_incomplete(self):
        full_count = sum(1 for _ in offered_schedule("small"))
        result = analyze_schedule_prefix(
            islice(offered_schedule("small"), 11),
            {"modify": Fraction(7, 10), "create": Fraction(3, 20),
             "delete": Fraction(1, 10), "compound": Fraction(1, 20)},
            max_offers=11, expected_offers=full_count,
        )
        self.assertEqual(result["offered_count"], 11)
        self.assertFalse(result["complete"])
        self.assertEqual(result["expected_offers"], full_count)

    def test_rejects_invalid_weights_deadlines_and_unbounded_streams(self):
        with self.assertRaisesRegex(ValueError, "sum to exactly one"):
            analyze_schedule_prefix([], {"modify": Fraction(1, 2)}, max_offers=1)
        with self.assertRaisesRegex(ValueError, "exact rational"):
            analyze_schedule_prefix([], {"modify": 1.0}, max_offers=1)
        with self.assertRaisesRegex(ValueError, "deadline"):
            analyze_schedule_prefix(
                [offer(2, 0, 0, "modify"), offer(1, 0, 0, "modify")],
                {"modify": Fraction(1)}, max_offers=3,
            )
        with self.assertRaisesRegex(ValueError, "exceeds max_offers"):
            analyze_schedule_prefix(
                (offer(i, 0, 0, "modify", i) for i in range(4)),
                {"modify": Fraction(1)}, max_offers=3,
            )
        with self.assertRaisesRegex(ValueError, "positive integer"):
            analyze_schedule_prefix([], {"modify": Fraction(1)}, max_offers=0)

    def test_first_deadline_is_retained_for_tied_extrema(self):
        result = analyze_schedule_prefix(
            [offer(5, 0, 0, "create"), offer(9, 0, 0, "create")],
            {"modify": Fraction(1, 2), "create": Fraction(1, 2)}, max_offers=2,
        )
        self.assertEqual(overall(result)["max_positive"]["deadline_ns"], 5)


if __name__ == "__main__":
    unittest.main()
