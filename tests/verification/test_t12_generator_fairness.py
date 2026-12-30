"""Focused synthetic fairness accounting for actual T12 offered schedules."""

from dataclasses import replace
import unittest

from scripts.verification.t12_generator_fairness import summarize_fairness
from scripts.verification.t12_offered_schedule import offered_schedule


def by_editor(result, editor_index, guild_index=0, board_index=0):
    return next(item for item in result["editors"]
                if item["guild_index"] == guild_index and item["board_index"] == board_index
                and item["editor_index"] == editor_index)


def by_board(result, guild_index=0, board_index=0):
    return next(item for item in result["boards"]
                if item["guild_index"] == guild_index and item["board_index"] == board_index)


class GeneratorFairnessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.small = list(offered_schedule("small"))

    def test_fully_served_small_profile_reports_all_fractions(self):
        result = summarize_fairness("small", self.small, self.small)
        self.assertEqual(result["profile"], "small")
        self.assertEqual(len(result["boards"]), 1)
        for editor_index in range(2):
            row = by_editor(result, editor_index)
            count = sum(offer.editor_index == editor_index for offer in self.small)
            for stage in ("offered", "started", "finished"):
                self.assertEqual(row[stage + "_count"], count)
                self.assertEqual(row[stage + "_fraction"], 1.0)
            self.assertEqual(row["longest_unstarted_run"], 0)
        self.assertEqual(by_board(result)["worst_served_editor"], 0)

    def test_starvation_is_visible_per_editor(self):
        served = [offer for offer in self.small if offer.editor_index == 1]
        result = summarize_fairness("small", served, served)
        starved = by_editor(result, 0)
        self.assertEqual(starved["started_count"], 0)
        self.assertEqual(starved["started_fraction"], 0.0)
        self.assertEqual(starved["finished_count"], 0)
        self.assertEqual(starved["finished_fraction"], 0.0)
        self.assertEqual(starved["longest_unstarted_run"], 600)
        self.assertEqual(by_board(result)["worst_served_editor"], 0)

    def test_equal_aggregate_counts_keep_different_distributions(self):
        concentrated = [offer for offer in self.small if offer.editor_index == 0]
        balanced = []
        for editor_index in range(2):
            editor_offers = [offer for offer in self.small if offer.editor_index == editor_index]
            balanced.extend(editor_offers[::2])
        self.assertEqual(len(concentrated), len(balanced))
        first = summarize_fairness("small", concentrated, concentrated)
        second = summarize_fairness("small", balanced, balanced)
        self.assertEqual(first["started_count"], second["started_count"])
        self.assertNotEqual([row["started_count"] for row in first["editors"]],
                            [row["started_count"] for row in second["editors"]])
        self.assertEqual(by_board(first)["worst_served_editor"], 1)

    def test_scope_is_part_of_offer_identity_not_sequence_alone(self):
        first = self.small[0]
        altered_scope = replace(first, guild_index=first.guild_index + 1)
        with self.assertRaises(ValueError):
            summarize_fairness("small", [first, altered_scope], [])

    def test_duplicate_and_unmatched_starts_are_rejected(self):
        first = self.small[0]
        with self.assertRaises(ValueError):
            summarize_fairness("small", [first, first], [])
        with self.assertRaises(ValueError):
            summarize_fairness("small", [replace(first, sequence=-1)], [])

    def test_finish_requires_matching_start_and_rejects_duplicate(self):
        first, second = self.small[:2]
        with self.assertRaises(ValueError):
            summarize_fairness("small", [first], [second])
        with self.assertRaises(ValueError):
            summarize_fairness("small", [first], [first, first])


if __name__ == "__main__":
    unittest.main()
