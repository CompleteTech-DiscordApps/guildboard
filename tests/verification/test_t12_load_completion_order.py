"""Synthetic tests for scheduled versus terminal T12 load order."""

import itertools
import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_completion_order import (
    TerminalObservation,
    summarize_completion_order,
)
from scripts.verification.t12_offered_schedule import Offer


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def make_offers(count, *, guild=0, board=0, editor=0):
    return [Offer(i, guild, board, editor, i, "modify", 32) for i in range(count)]


def observation(offer, seconds):
    return TerminalObservation(
        offer.guild_index, offer.board_index, offer.editor_index, offer.sequence,
        BASE + timedelta(seconds=seconds),
    )


def summarize(offers, terminal):
    return summarize_completion_order(offers, terminal)


class CompletionOrderTests(unittest.TestCase):
    def test_ordered_run_has_no_inversions_or_displacement(self):
        offers = make_offers(4)
        result = summarize(offers, [observation(item, item.sequence) for item in offers])
        self.assertEqual(result["totals"], {
            "scheduled": 4, "completed": 4, "unfinished": 0,
            "inversions": 0, "max_displacement": 0,
        })

    def test_reversed_run_counts_all_overtakes_and_full_rank_gap(self):
        offers = make_offers(5)
        result = summarize(offers, [observation(item, 5 - item.sequence) for item in offers])
        group = result["groups"][0]
        self.assertEqual(group["inversions"], 10)
        self.assertEqual(group["max_displacement"], 4)

    def test_equal_timestamps_are_ties_not_inversions(self):
        offers = make_offers(4)
        terminal = [observation(offers[0], 1), observation(offers[2], 1),
                    observation(offers[1], 2), observation(offers[3], 2)]
        result = summarize(offers, terminal)
        self.assertEqual(result["totals"]["inversions"], 1)
        self.assertEqual(result["totals"]["max_displacement"], 1)

    def test_groups_are_scoped_by_guild_board_and_editor(self):
        offers = make_offers(2) + make_offers(2, guild=1) + make_offers(2, board=1) + make_offers(2, editor=1)
        terminal = [observation(item, 10 - item.sequence) for item in offers]
        result = summarize(offers, terminal)
        self.assertEqual(len(result["groups"]), 4)
        self.assertEqual([item["inversions"] for item in result["groups"]], [1, 1, 1, 1])

    def test_missing_completions_are_reported_separately(self):
        offers = make_offers(3)
        result = summarize(offers, [observation(offers[0], 1)])
        self.assertEqual(result["totals"]["completed"], 1)
        self.assertEqual(result["totals"]["unfinished"], 2)
        self.assertEqual(result["totals"]["inversions"], 0)

    def test_duplicate_completion_and_mismatched_known_sequence_are_rejected(self):
        offers = make_offers(2)
        duplicate = observation(offers[0], 1)
        with self.assertRaisesRegex(ValueError, "duplicates a completion"):
            summarize(offers, [duplicate, duplicate])
        wrong_scope = TerminalObservation(9, offers[0].board_index, offers[0].editor_index,
                                          offers[0].sequence, BASE)
        with self.assertRaisesRegex(ValueError, "mismatched scope"):
            summarize(offers, [wrong_scope])

    def test_small_permutations_match_brute_force_reference(self):
        for count in range(1, 7):
            offers = make_offers(count)
            for permutation in itertools.permutations(range(count)):
                # Completion timestamp position equals the supplied completion order.
                terminal = [observation(offers[index], position)
                            for position, index in enumerate(permutation)]
                positions = {scheduled: completed for completed, scheduled in enumerate(permutation)}
                pairs = [(earlier, later) for earlier in range(count)
                         for later in range(earlier + 1, count)
                         if positions[later] < positions[earlier]]
                result = summarize(offers, terminal)["totals"]
                self.assertEqual(result["inversions"], len(pairs))
                self.assertEqual(result["max_displacement"],
                                 max((later - earlier for earlier, later in pairs), default=0))

    def test_timing_inversion_carries_no_durable_revision_claim(self):
        result = summarize(make_offers(2), [observation(make_offers(2)[0], 2)])
        self.assertIn("do not establish durable revision order", result["interpretation"])


if __name__ == "__main__":
    unittest.main()
