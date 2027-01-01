"""Synthetic tests for scheduled versus observed generator start order."""

import random
import unittest

from scripts.verification.t12_load_start_inversion import (
    StartObservation,
    summarize_start_inversions,
)
from scripts.verification.t12_offered_schedule import Offer


def offer(sequence, *, deadline=None, guild=0, board=0, editor=0):
    return Offer(sequence if deadline is None else deadline, guild, board, editor,
                 sequence, "modify", 32)


def started(item, when):
    return StartObservation(item.guild_index, item.board_index, item.editor_index,
                            item.sequence, when)


class StartInversionTests(unittest.TestCase):
    def test_reversed_starts_count_strict_pairs_and_deadline_displacement(self):
        offers = [offer(i, deadline=i * 10) for i in range(4)]
        result = summarize_start_inversions(offers, [started(item, 30 - item.sequence) for item in offers])
        self.assertEqual(result["totals"], {
            "offered": 4, "started": 4, "unstarted": 0,
            "inversions": 6, "max_displacement_ns": 30,
        })

    def test_equal_deadlines_and_simultaneous_starts_are_ties(self):
        offers = [offer(0, deadline=10), offer(1, deadline=10),
                  offer(2, deadline=20), offer(3, deadline=30)]
        rows = [started(offers[0], 5), started(offers[1], 4),
                started(offers[2], 4), started(offers[3], 3)]
        result = summarize_start_inversions(offers, rows)
        self.assertEqual(result["totals"]["inversions"], 4)
        self.assertEqual(result["totals"]["max_displacement_ns"], 20)

    def test_editor_groups_and_overall_totals_are_scoped(self):
        offers = ([offer(0, deadline=0), offer(1, deadline=1)]
                  + [offer(0, deadline=0, board=1), offer(1, deadline=1, board=1)])
        starts = [started(item, 10 - item.sequence) for item in offers]
        result = summarize_start_inversions(offers, starts)
        self.assertEqual([group["inversions"] for group in result["groups"]], [1, 1])
        self.assertEqual(result["totals"]["inversions"], 2)

    def test_overlapping_sequences_on_different_boards_join_by_full_identity(self):
        first = offer(0, deadline=0)
        second = offer(0, deadline=8, board=1)
        result = summarize_start_inversions(
            [first, second], [started(first, 5), started(second, 2)]
        )
        self.assertEqual(result["totals"]["inversions"], 0)
        self.assertEqual(result["totals"]["started"], 2)

    def test_duplicate_and_unmatched_observations_are_rejected(self):
        item = offer(0)
        row = started(item, 1)
        with self.assertRaisesRegex(ValueError, "duplicates an observation"):
            summarize_start_inversions([item], [row, row])
        with self.assertRaisesRegex(ValueError, "mismatched scope"):
            summarize_start_inversions([item], [StartObservation(0, 9, 0, 0, 1)])

    def test_never_started_work_is_counted_separately(self):
        offers = [offer(i) for i in range(3)]
        result = summarize_start_inversions(offers, [started(offers[0], 10)])
        self.assertEqual((result["totals"]["started"], result["totals"]["unstarted"]), (1, 2))
        self.assertEqual(result["totals"]["inversions"], 0)

    def test_empty_input(self):
        self.assertEqual(summarize_start_inversions([], []), {
            "groups": [],
            "totals": {"offered": 0, "started": 0, "unstarted": 0,
                       "inversions": 0, "max_displacement_ns": 0},
            "interpretation": (
                "Synthetic start-order inversions describe observed generator timing only; "
                "completion timing and durable revision order are excluded."
            ),
        })

    def test_seeded_small_schedules_match_brute_force(self):
        rng = random.Random(734091)
        for size in range(1, 25):
            for _ in range(20):
                deadlines = [rng.randrange(0, 8) for _ in range(size)]
                times = [rng.randrange(0, 8) for _ in range(size)]
                offers = [offer(i, deadline=deadlines[i]) for i in range(size)]
                starts = [started(item, times[i]) for i, item in enumerate(offers)]
                pairs = [
                    (earlier, later)
                    for earlier in range(size)
                    for later in range(size)
                    if deadlines[earlier] < deadlines[later] and times[earlier] > times[later]
                ]
                result = summarize_start_inversions(offers, starts)["totals"]
                self.assertEqual(result["inversions"], len(pairs))
                self.assertEqual(result["max_displacement_ns"],
                                 max((deadlines[later] - deadlines[earlier]
                                      for earlier, later in pairs), default=0))


if __name__ == "__main__":
    unittest.main()
