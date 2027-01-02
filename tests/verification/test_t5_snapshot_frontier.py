"""Focused tests for the synthetic snapshot recovery frontier."""

import unittest

from scripts.verification.t5_snapshot_frontier import evaluate_frontier
from scripts.verification.t5_tail_budget import Candidate, Event, Snapshot


class SnapshotFrontierTests(unittest.TestCase):
    def candidate(self, cut, *, target=6, snapshot_bytes=100, guild="g", board="b", lineage="l"):
        return Candidate(Snapshot(guild, board, lineage, cut, snapshot_bytes), target)

    def events(self, *, guild="g", board="b", lineage="l", sizes=None):
        return [Event(guild, board, lineage, revision, size)
                for revision, size in enumerate(sizes or [10] * 6, 1)]

    def run_frontier(self, candidates, events, *, snapshots=1000, total=1000,
                     tail_events=100, tail_bytes=1000):
        return evaluate_frontier(
            candidates, events, max_tail_events=tail_events,
            max_tail_bytes=tail_bytes, max_snapshot_bytes=snapshots,
            max_total_bytes=total,
        )

    def test_recent_snapshot_trades_more_snapshot_bytes_for_fewer_events(self):
        candidates = [self.candidate(2, snapshot_bytes=10),
                      self.candidate(5, snapshot_bytes=50)]
        results = self.run_frontier(candidates, self.events(sizes=[10] * 6))
        self.assertEqual([(r.total_bytes, r.tail_events, r.on_frontier) for r in results],
                         [(50, 4, True), (60, 1, True)])

    def test_exact_ties_remain_visible(self):
        results = self.run_frontier(
            [self.candidate(5, snapshot_bytes=20), self.candidate(5, snapshot_bytes=20)],
            self.events(sizes=[10] * 6),
        )
        self.assertEqual([r.on_frontier for r in results], [True, True])
        self.assertEqual([r.total_bytes for r in results], [30, 30])

    def test_scope_and_lineage_are_isolated(self):
        candidates = [self.candidate(5), self.candidate(5, guild="other"),
                      self.candidate(5, lineage="restored")]
        results = self.run_frontier(candidates, self.events())
        self.assertEqual([r.reason for r in results],
                         [None, "tail_gap", "tail_gap"])
        self.assertEqual([r.on_frontier for r in results], [True, False, False])

    def test_feasible_candidates_for_different_boards_both_remain_on_frontier(self):
        candidates = [self.candidate(6, snapshot_bytes=10, board="boardA"),
                      self.candidate(6, snapshot_bytes=100, board="boardB")]
        events = self.events(board="boardA") + self.events(board="boardB")

        results = self.run_frontier(candidates, events)

        self.assertEqual([r.feasible for r in results], [True, True])
        self.assertEqual([r.total_bytes for r in results], [10, 100])
        self.assertEqual([r.on_frontier for r in results], [True, True])

    def test_gap_and_over_budget_candidates_have_reasons(self):
        candidates = [self.candidate(2), self.candidate(5, snapshot_bytes=101),
                      self.candidate(5, snapshot_bytes=20)]
        events = [Event("g", "b", "l", 3, 10), Event("g", "b", "l", 5, 10),
                  Event("g", "b", "l", 6, 10)]
        results = self.run_frontier(candidates, events, snapshots=100, total=29)
        self.assertEqual([r.reason for r in results], ["tail_gap", "snapshot_byte_limit",
                                                       "total_byte_limit"])
        self.assertFalse(any(r.on_frontier for r in results))

    def test_missing_snapshot_observation_is_not_zero(self):
        results = self.run_frontier(
            [self.candidate(6, snapshot_bytes=None), self.candidate(6, snapshot_bytes=0)],
            self.events(),
        )
        self.assertEqual([r.reason for r in results], ["snapshot_size_unavailable", None])
        self.assertIsNone(results[0].total_bytes)
        self.assertEqual(results[1].total_bytes, 0)

    def test_explicit_snapshot_and_total_bounds_are_enforced(self):
        results = self.run_frontier(
            [self.candidate(6, snapshot_bytes=11), self.candidate(6, snapshot_bytes=10)],
            self.events(), snapshots=10, total=10,
        )
        self.assertEqual([r.reason for r in results], ["snapshot_byte_limit", None])
        unavailable = evaluate_frontier(
            [self.candidate(6)], self.events(), max_tail_events=10,
            max_tail_bytes=100, max_snapshot_bytes=10, max_total_bytes=None,
        )[0]
        self.assertEqual(unavailable.reason, "total_bound_unavailable")

    def test_empty_feasible_set_has_no_frontier_choice(self):
        results = self.run_frontier(
            [self.candidate(5, snapshot_bytes=100)], self.events(), total=1,
        )
        self.assertEqual((results[0].reason, results[0].on_frontier),
                         ("total_byte_limit", False))

    def test_frontier_matches_brute_force_for_small_inventory(self):
        events = self.events(sizes=[3, 2, 4, 1])
        candidates = [
            self.candidate(cut, target=4, snapshot_bytes=snapshot_bytes)
            for cut in range(5) for snapshot_bytes in (0, 2, 5)
        ]
        results = self.run_frontier(candidates, events, snapshots=5, total=20,
                                    tail_events=4, tail_bytes=20)
        feasible = []
        for result in results:
            cut = result.candidate.snapshot.revision
            observed = events[cut:4]
            expected_tail_events = 4 - cut
            expected_tail_bytes = sum(event.encoded_bytes for event in observed)
            snapshot_bytes = result.candidate.snapshot.transfer_bytes
            expected_ok = (snapshot_bytes <= 5 and expected_tail_events <= 4
                           and expected_tail_bytes <= 20
                           and snapshot_bytes + expected_tail_bytes <= 20)
            self.assertEqual(result.feasible, expected_ok)
            if expected_ok:
                feasible.append((snapshot_bytes + expected_tail_bytes, expected_tail_events))
        for result in results:
            if not result.feasible:
                self.assertFalse(result.on_frontier)
                continue
            objective = (result.total_bytes, result.tail_events)
            expected_frontier = not any(
                other[0] <= objective[0] and other[1] <= objective[1]
                and other != objective for other in feasible
            )
            self.assertEqual(result.on_frontier, expected_frontier)


if __name__ == "__main__":
    unittest.main()
