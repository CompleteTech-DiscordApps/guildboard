"""Synthetic editor completion gaps for GB-T12.04.01.V1 and GB-T11.02.02.T1."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from itertools import pairwise, product

from scripts.verification import t12_board_skew as board
from scripts.verification.t12_generator_fairness import summarize_fairness
from scripts.verification.t12_load_editor_starvation import (
    MAX_INTERVALS,
    MAX_ROWS,
    ActiveInterval,
    summarize_editor_starvation,
)
from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_offered_schedule import Offer, offered_schedule


BASE = datetime(2026, 12, 29, tzinfo=timezone.utc)


def at(ms):
    return BASE + timedelta(milliseconds=ms)


def active(start=0, end=10, *, guild=0, board=0, editor=0):
    return ActiveInterval(guild, board, editor, at(start), at(end))


def attempt(sequence, start, end, outcome="success", *, guild=0, board=0, editor=0):
    offer = Offer(start * 1_000_000, guild, board, editor, sequence, "modify", 32)
    return offer, Observation(at(start), at(start), at(end) if end is not None else None, outcome)


def report(rows, intervals=(active(),)):
    return summarize_editor_starvation(rows, active_intervals=intervals)


class EditorStarvationTests(unittest.TestCase):
    def test_busy_board_and_full_generator_service_can_hide_one_editor_without_success(self):
        offers = list(offered_schedule("small"))
        rows = []
        board_rows = []
        for offer in offers:
            start = offer.deadline_ns // 1_000_000
            success = offer.editor_index == 0
            rows.append((offer, Observation(at(start), at(start), at(start + 500),
                                            "success" if success else "conflict")))
            # Reserve a second before the workload for the board's first phase.
            when = 1_000_000_000 + offer.deadline_ns
            board_rows.append(board.Observation("g", "b", when, when + 500_000_000, success))

        # The board sees progress and the generator counts every terminal result.
        context = board.summarize_board_skew(
            board_rows, busy_board=board.Board("g", "b"),
            control_boards=[board.Board("g", "c"), board.Board("h", "c")],
            phases=[board.Phase("before", 0, 1_000_000_000),
                    board.Phase("during", 1_000_000_000, 301_000_000_000),
                    board.Phase("after", 301_000_000_000, 302_000_000_000)],
        )
        busy = context["phases"]["during"]["boards"][0]
        self.assertEqual((busy["completed"], busy["successful"]), (1200, 600))
        generator = summarize_fairness("small", offers, offers)
        self.assertEqual(generator["boards"][0]["worst_finished_fraction"], 1.0)

        result = report(rows, [active(end=300_000, editor=i) for i in range(2)])
        self.assertEqual(result["editors_with_offers_but_no_success"], 1)
        self.assertEqual(result["attempts"]["successful"], 600)
        self.assertEqual(result["attempts"]["failed"], 600)
        self.assertEqual(result["failure_outcomes"]["conflict"], 600)
        self.assertEqual(result["gaps"], {"leading": 1, "between": 599, "trailing": 0,
                                          "no_success": 1})
        self.assertEqual(result["longest_outstanding_gap_ms"], {
            "sample_count": 2, "p50": 500, "p95": 300_000, "p99": 300_000, "max": 300_000,
        })
        self.assertEqual(result["evidence_class"], "fixture")
        self.assertFalse(result["causation_inferred"])
        self.assertFalse(result["fairness_threshold_applied"])

    def test_quiet_editor_is_counted_but_supplies_no_gap_sample(self):
        result = report([], [active(end=1000)])
        self.assertEqual(result["editors_without_offers"], 1)
        self.assertEqual(result["intervals_without_offers"], 1)
        self.assertEqual(result["editors_with_offers_but_no_success"], 0)
        self.assertEqual(result["time_ms"]["idle"], 1000)
        self.assertEqual(sum(result["gaps"].values()), 0)
        for key in ("longest_gap_ms", "longest_outstanding_gap_ms"):
            self.assertEqual(result[key], {
                "sample_count": 0, "p50": None, "p95": None, "p99": None, "max": None,
            })
        self.assertEqual(report([], [])["editors"], 0)

    def test_elapsed_edges_and_idle_time_are_distinct_from_demand(self):
        rows = [attempt(1, 3, 4), attempt(2, 7, 8), attempt(3, 8, 9, "loss")]
        result = report(rows)
        self.assertEqual(result["gaps"], {"leading": 1, "between": 1, "trailing": 1,
                                          "no_success": 0})
        self.assertEqual(result["longest_gap_ms"]["max"], 4)
        self.assertEqual(result["longest_outstanding_gap_ms"]["max"], 1)
        self.assertEqual(result["time_ms"], {"idle": 7, "waiting_only": 0, "in_flight": 3})

    def test_overlaps_use_completion_order_and_only_success_breaks_continuous_demand(self):
        rows = [attempt(1, 0, 10), attempt(2, 1, 4), attempt(3, 2, 5, "timeout"),
                attempt(4, 3, 4), attempt(5, 4, 4)]
        result = report(rows)
        self.assertEqual(result, report(rows[::-1]))
        self.assertEqual(result["time_ms"]["in_flight"], 10)
        self.assertEqual(result["attempts"]["successful"], 4)
        self.assertEqual(result["failure_outcomes"]["timeout"], 1)
        self.assertEqual(result["gaps"], {"leading": 1, "between": 1, "trailing": 0,
                                          "no_success": 0})
        self.assertEqual(result["longest_outstanding_gap_ms"]["max"], 6)

    def test_compare_pairs_to_independent_four_tick_grid(self):
        cases = [(start, end, outcome) for start in range(4) for end in range(start, 6)
                 for outcome in ("success", "rejection")]
        for pair in product(cases, repeat=2):
            rows = [attempt(i, *case) for i, case in enumerate(pair)]
            result = report(rows, [active(end=4)])
            successes = {b for _, b, outcome in pair if b <= 4 and outcome == "success"}
            edges = sorted({0, 4, *successes})
            elapsed = max(b - a for a, b in pairwise(edges))
            busy = longest = current = 0
            for tick in range(4):
                if tick in successes:
                    current = 0
                occupied = any(a <= tick < b for a, b, _ in pair)
                busy += occupied
                current = current + 1 if occupied else 0
                longest = max(longest, current)
            self.assertEqual(result["longest_gap_ms"]["max"], elapsed, pair)
            self.assertEqual(result["longest_outstanding_gap_ms"]["max"], longest, pair)
            self.assertEqual(result["time_ms"]["in_flight"], busy, pair)
            self.assertEqual(result["time_ms"]["idle"], 4 - busy, pair)

    def test_delayed_start_and_terminal_failure_leave_a_trailing_gap(self):
        rows = [attempt(0, 0, 2), attempt(1, 1, 5, "rejection"),
                (attempt(2, 3, 8)[0], Observation(at(3), at(7)))]
        result = report(rows)
        self.assertEqual(result["attempts"]["censored"], 1)
        self.assertEqual(result["time_ms"], {"idle": 0, "waiting_only": 2, "in_flight": 8})
        self.assertEqual(result["gaps"]["trailing"], 1)
        self.assertEqual(result["longest_gap_ms"]["max"], 8)
        self.assertEqual(result["longest_outstanding_gap_ms"]["max"], 8)

    def test_scoped_sequences_and_anonymous_distribution_weight_each_editor_once(self):
        rows = [attempt(7, 0, 2), attempt(7, 0, 5, board=1), attempt(7, 0, 9, guild=1)]
        windows = [active(end=2), active(end=5, board=1), active(end=9, guild=1)]
        result = report(rows, windows)
        self.assertEqual(result["editors"], 3)
        self.assertEqual(result["longest_gap_ms"]["p50"], 5)
        self.assertEqual(result["longest_gap_ms"]["max"], 9)
        # Relabel every scope and sequence. No identity or input ordering survives.
        relabeled = [(replace(o, guild_index=999999 - o.guild_index, sequence=987654), obs)
                     for o, obs in rows]
        self.assertEqual(result, report(relabeled[::-1], [
            replace(w, guild_index=999999 - w.guild_index) for w in reversed(windows)
        ]))
        serialized = json.dumps(result, allow_nan=False)
        for key in ("guild_index", "board_index", "editor_index", "sequence", "deadline_ns"):
            self.assertNotIn(key, serialized)

    def test_disconnected_activity_censors_late_work_and_never_bridges_the_break(self):
        intervals = [active(20, 24), active(0, 3), active(3, 6), active(30, 100)]
        rows = [attempt(1, 0, 21), attempt(2, 20, 24)]
        result = report(rows, intervals)
        self.assertEqual(result["active_intervals"], 3)
        self.assertEqual(result["intervals_without_offers"], 1)
        self.assertEqual(result["attempts"]["censored"], 1)
        self.assertEqual(result["attempts"]["successful"], 1)
        self.assertEqual(result["editors_with_offers_but_no_success"], 0)
        self.assertEqual(result["longest_gap_ms"]["sample_count"], 1)
        self.assertEqual(result["longest_gap_ms"]["max"], 6)
        self.assertEqual(result["longest_outstanding_gap_ms"]["max"], 6)
        self.assertEqual(result, report(rows, intervals[::-1]))

    def test_untimed_outcomes_and_missing_starts_do_not_invent_progress(self):
        rows = [(attempt(1, 1, 2)[0], Observation(at(1))),
                attempt(2, 4, None, "success"), attempt(3, 5, None, "timeout"),
                attempt(4, 6, 7, None), attempt(5, 8, 9, "throttle")]
        result = report(rows)
        self.assertEqual(result["attempts"], {
            "offered": 5, "started": 4, "not_started": 1, "completed": 2,
            "successful": 0, "failed": 1, "unknown_outcome": 1, "censored": 3,
        })
        self.assertEqual(result["untimed_outcomes"]["success"], 1)
        self.assertEqual(result["untimed_outcomes"]["timeout"], 1)
        self.assertEqual(result["failure_outcomes"]["throttle"], 1)
        self.assertEqual(result["time_ms"], {"idle": 1, "waiting_only": 3, "in_flight": 6})
        self.assertEqual(result["longest_outstanding_gap_ms"]["max"], 9)
        self.assertEqual(result["gaps"]["no_success"], 1)

    def test_nearest_rank_keeps_microseconds_and_equivalent_time_zones(self):
        intervals = [active(end=i + .001, editor=i) for i in range(1, 21)]
        offset = timezone(timedelta(hours=3))
        rows = [(attempt(0, 0, 1, editor=i)[0], Observation(BASE.astimezone(offset)))
                for i in range(1, 21)]
        self.assertEqual(report(rows, intervals)["longest_outstanding_gap_ms"], {
            "sample_count": 20, "p50": 10.001, "p95": 19.001, "p99": 20.001, "max": 20.001,
        })

    def test_rejects_invalid_pairs_scopes_and_time_order(self):
        offer, obs = attempt(1, 2, 5)
        for row in [
            (offer,), (obs, offer), (offer, None),
            (replace(offer, guild_index=1), obs), (replace(offer, board_index=True), obs),
            (replace(offer, editor_index=-1), obs), (replace(offer, sequence=False), obs),
            (replace(offer, deadline_ns=-1), obs), (replace(offer, payload_bytes=True), obs),
            (replace(offer, operation=""), obs),
            (offer, replace(obs, offered_at=at(2).replace(tzinfo=None))),
            (offer, replace(obs, started_at=None)), (offer, replace(obs, started_at=at(1))),
            (offer, replace(obs, completed_at=at(0))), (offer, replace(obs, outcome="other")),
            attempt(2, 10, 11),
        ]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                report([row])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            report([(offer, obs), (replace(offer, operation="create"), obs)])

    def test_rejects_invalid_windows_and_bounds_work_before_iteration(self):
        for windows in [
            [active(3, 3)], [active(3, 2)], [active(0, 4), active(3, 6)], [active(guild=True)],
            [None], [replace(active(), ended_at=at(10).replace(tzinfo=None))],
        ]:
            with self.subTest(windows=windows), self.assertRaises(ValueError):
                report([], windows)
        for rows, windows in [(iter(()), []), ([], iter(())), ([None] * (MAX_ROWS + 1), []),
                              ([], [None] * (MAX_INTERVALS + 1))]:
            with self.assertRaisesRegex(ValueError, "bounded"):
                report(rows, windows)


if __name__ == "__main__":
    unittest.main()
