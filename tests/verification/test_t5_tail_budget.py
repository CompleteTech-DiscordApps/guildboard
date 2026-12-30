"""Focused tests for bounded synthetic snapshot-tail feasibility."""

import unittest

from scripts.verification.t5_tail_budget import Candidate, Event, Snapshot, evaluate_candidates


class TailBudgetTests(unittest.TestCase):
    def candidate(self, *, cut=5, target=7, guild="g1", board="b1", lineage="l1",
                  snapshot_bytes=900):
        return Candidate(
            snapshot=Snapshot(guild, board, lineage, cut, snapshot_bytes),
            target_revision=target,
        )

    def event(self, revision, size=10, *, guild="g1", board="b1", lineage="l1"):
        return Event(guild, board, lineage, revision, size)

    def test_exact_bounds_and_zero_length_tail(self):
        results = evaluate_candidates(
            [self.candidate(), self.candidate(cut=7, target=7)],
            [self.event(6, 10), self.event(7, 20)], max_tail_events=2, max_tail_bytes=30,
        )
        self.assertEqual(
            [(r.feasible, r.reason, r.tail_events, r.tail_bytes, r.snapshot_bytes) for r in results],
            [(True, None, 2, 30, 900), (True, None, 0, 0, 900)],
        )

    def test_each_replay_bound_reports_its_limit(self):
        events = [self.event(6, 10), self.event(7, 20)]
        by_count = evaluate_candidates([self.candidate()], events, 1, 100)[0]
        by_bytes = evaluate_candidates([self.candidate()], events, 2, 29)[0]
        self.assertEqual((by_count.feasible, by_count.reason), (False, "tail_event_limit"))
        self.assertEqual((by_bytes.feasible, by_bytes.reason), (False, "tail_byte_limit"))

    def test_gap_before_cut_and_after_target_do_not_block_replay(self):
        results = evaluate_candidates(
            [self.candidate()], [self.event(2), self.event(6), self.event(7), self.event(9)], 2, 20,
        )
        self.assertTrue(results[0].feasible)
        self.assertEqual(results[0].tail_events, 2)

    def test_gap_inside_tail_blocks_candidate(self):
        result = evaluate_candidates(
            [self.candidate()], [self.event(6), self.event(8)], 10, 100,
        )[0]
        self.assertEqual((result.feasible, result.reason), (False, "tail_gap"))

    def test_duplicate_revisions_inside_tail_block_candidate(self):
        result = evaluate_candidates(
            [self.candidate()], [self.event(6), self.event(6), self.event(7)], 10, 100,
        )[0]
        self.assertEqual((result.feasible, result.reason), (False, "duplicate_revision"))

    def test_mixed_scope_and_lineage_events_are_not_counted(self):
        result = evaluate_candidates(
            [self.candidate()],
            [self.event(6, 10), self.event(7, 10), self.event(7, 10, board="b2"),
             self.event(7, 10, lineage="l2"), self.event(7, 10, guild="g2")],
            2, 20,
        )[0]
        self.assertTrue(result.feasible)
        self.assertEqual((result.tail_events, result.tail_bytes), (2, 20))

    def test_unavailable_size_is_reported_without_conflating_snapshot_bytes(self):
        result = evaluate_candidates(
            [self.candidate(snapshot_bytes=777)], [self.event(6, None), self.event(7, 20)], 2, 100,
        )[0]
        self.assertEqual((result.feasible, result.reason), (False, "tail_size_unavailable"))
        self.assertIsNone(result.tail_bytes)
        self.assertEqual(result.snapshot_bytes, 777)

    def test_repeated_candidates_build_the_event_index_once(self):
        class OnePass:
            def __init__(self, events):
                self.events = events
                self.iterations = 0

            def __iter__(self):
                self.iterations += 1
                if self.iterations > 1:
                    raise AssertionError("event history rescanned")
                return iter(self.events)

        events = OnePass([self.event(i) for i in range(1, 101)])
        candidates = [self.candidate(cut=i, target=100) for i in range(1, 20)]
        results = evaluate_candidates(candidates, events, 100, 1000)
        self.assertEqual(len(results), len(candidates))
        self.assertEqual(events.iterations, 1)

    def test_invalid_or_unavailable_bounds_block_without_scanning(self):
        for event_limit, byte_limit in ((None, 10), (10, None), (-1, 10), (10, -1), (True, 10)):
            with self.subTest(event_limit=event_limit, byte_limit=byte_limit):
                result = evaluate_candidates(
                    [self.candidate()], [self.event(6)], event_limit, byte_limit,
                )[0]
                self.assertFalse(result.feasible)
                self.assertEqual(result.reason, "replay_bound_unavailable")

    def test_invalid_cut_order_is_labeled(self):
        result = evaluate_candidates([self.candidate(cut=8, target=7)], [], 10, 100)[0]
        self.assertEqual((result.feasible, result.reason), (False, "invalid_cut_range"))


if __name__ == "__main__":
    unittest.main()
