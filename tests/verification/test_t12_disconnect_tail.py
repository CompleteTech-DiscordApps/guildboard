"""Deterministic synthetic observations for the T12 disconnect workload."""

import unittest

from scripts.verification.t12_disconnect_tail import (
    MAX_EXPLICIT_GAPS, Client, Observation, analyze_disconnect_tail,
)
from scripts.verification.t12_offered_schedule import offered_schedule

START = 100_000_000_000
DURATION = 30_000_000_000
END = START + DURATION
CLIENT = Client(0, 0, 0)


def accepted(revision, when, *, guild=0, board=0, lineage="lineage-a", editor=None):
    return Observation(guild, board, lineage, revision, when, editor_index=editor)


def cursor(revision, *, lineage="lineage-a", when=START):
    return Observation(
        CLIENT.guild_index, CLIENT.board_index, lineage, 0, when,
        editor_index=CLIENT.editor_index, cursor_revision=revision,
    )


def analyze(observations, *, offers=(), start=START):
    return analyze_disconnect_tail(
        offers, observations, client=CLIENT, start_ns=start, duration_ns=DURATION,
    )


class DisconnectTailTests(unittest.TestCase):
    def test_interval_includes_start_excludes_end_and_reports_cuts(self):
        result = analyze([
            cursor(40), accepted(41, START), accepted(42, END - 1), accepted(43, END),
        ])
        self.assertEqual(result.pre_cursor, 40)
        self.assertEqual(result.pre_cursor_lineage, "lineage-a")
        self.assertEqual(result.missed_revisions, (("lineage-a", 41), ("lineage-a", 42)))
        self.assertEqual(result.end_cut, 42)
        self.assertEqual(result.end_cut_lineage, "lineage-a")

    def test_selected_client_offers_come_from_existing_schedule(self):
        schedule = list(offered_schedule("small"))
        result = analyze([], offers=schedule, start=0)
        expected = sum(
            offer.guild_index == CLIENT.guild_index
            and offer.board_index == CLIENT.board_index
            and offer.editor_index == CLIENT.editor_index
            and 0 <= offer.deadline_ns < DURATION
            for offer in schedule
        )
        self.assertEqual(result.offers, expected)
        self.assertGreater(result.offers, 0)

    def test_exactly_500_is_within_proposed_experiment(self):
        result = analyze([cursor(0)] + [accepted(rev, START + 1) for rev in range(1, 501)])
        self.assertEqual(result.missed_count, 500)
        self.assertEqual(result.event_limit, 500)
        self.assertTrue(result.within_proposed_experiment)
        self.assertFalse(result.exceeded_proposed_experiment)

    def test_501_exceeds_proposed_experiment(self):
        result = analyze([cursor(0)] + [accepted(rev, START + 1) for rev in range(1, 502)])
        self.assertEqual(result.missed_count, 501)
        self.assertFalse(result.within_proposed_experiment)
        self.assertTrue(result.exceeded_proposed_experiment)

    def test_quiet_board_has_no_missed_revisions(self):
        result = analyze([cursor(8)])
        self.assertEqual(result.missed_revisions, ())
        self.assertEqual(result.missed_count, 0)
        self.assertEqual(result.end_cut, 8)
        self.assertFalse(result.gaps)

    def test_rejections_retries_other_boards_and_guilds_are_separate(self):
        result = analyze([
            cursor(3), accepted(4, START + 1),
            Observation(0, 0, "lineage-a", 5, START + 2, outcome="rejected"),
            Observation(0, 0, "lineage-a", 6, START + 3, outcome="retry"),
            accepted(4, START + 1, board=1),
            accepted(4, START + 1, guild=1),
        ])
        self.assertEqual(result.missed_revisions, (("lineage-a", 4),))
        self.assertEqual(result.accepted_observations, 1)
        self.assertEqual(result.rejected_observations, 1)
        self.assertEqual(result.retry_observations, 1)
        self.assertEqual(result.foreign_board_observations, 1)
        self.assertEqual(result.foreign_guild_observations, 1)

    def test_gaps_are_explicit_within_one_lineage(self):
        result = analyze([
            cursor(10), accepted(11, START + 1),
            accepted(14, START + 2),
        ])
        self.assertFalse(result.lineage_changed)
        self.assertEqual(result.gaps, (12, 13))
        self.assertEqual(result.missed_revisions,
                         (("lineage-a", 11), ("lineage-a", 14)))
        self.assertEqual(result.pre_cursor, 10)
        self.assertEqual(result.end_cut, 14)

    def test_duplicate_and_conflicting_identities_are_counted_once(self):
        row = accepted(11, START + 1)
        result = analyze([cursor(10), row, row, accepted(12, START + 2),
                          accepted(12, START + 3)])
        self.assertEqual(result.accepted_observations, 2)
        self.assertEqual(result.missed_revisions, (("lineage-a", 11),))
        self.assertEqual(result.conflicts, (("lineage-a", 12),))

    def test_delayed_known_observations_do_not_regress_cut(self):
        result = analyze([cursor(500), accepted(499, START + 1)])
        self.assertEqual(result.end_cut, 500)
        self.assertEqual(result.missed_count, 0)
        self.assertEqual(result.gaps, ())

    def test_large_gap_is_rejected_before_expansion(self):
        with self.assertRaisesRegex(ValueError, "gap"):
            analyze([cursor(0), accepted(10_000_000, START + 1)])
        result = analyze([cursor(0), accepted(MAX_EXPLICIT_GAPS + 1, START + 1)])
        self.assertEqual(len(result.gaps), MAX_EXPLICIT_GAPS)
        with self.assertRaisesRegex(ValueError, "gap"):
            analyze([cursor(0), accepted(MAX_EXPLICIT_GAPS + 2, START + 1)])

    def test_lineage_change_excludes_known_cursor_lineage(self):
        for count in (499, 500):
            with self.subTest(count=count):
                rows = [cursor(10), accepted(9, START + 1), accepted(10, START + 1)]
                rows += [accepted(rev, START + 1) for rev in range(11, 11 + count)]
                rows += [accepted(1, START + 2, lineage="lineage-b")]
                result = analyze(rows)
                self.assertEqual(result.missed_count, count + 1)
                self.assertEqual(result.within_proposed_experiment, count == 499)
                self.assertNotIn(("lineage-a", 10), result.missed_revisions)

    def test_lineage_change_is_explicit(self):
        result = analyze([
            cursor(10), accepted(11, START + 1),
            accepted(1, START + 2, lineage="lineage-b"),
        ])
        self.assertTrue(result.lineage_changed)
        self.assertEqual(result.end_cut_lineage, "lineage-b")
        self.assertEqual(result.end_cut, 1)
        self.assertEqual(result.missed_revisions,
                         (("lineage-a", 11), ("lineage-b", 1)))

    def test_lineage_returns_to_cursor_lineage(self):
        rows = [cursor(10), accepted(11, START + 1),
                accepted(1, START + 2, lineage="lineage-b"),
                accepted(12, START + 3)]
        for observations in (rows, list(reversed(rows))):
            result = analyze(observations)
            self.assertTrue(result.lineage_changed)
            self.assertEqual(result.accepted_observations, 3)
            self.assertEqual(result.missed_revisions,
                             (("lineage-a", 11), ("lineage-a", 12), ("lineage-b", 1)))
            self.assertEqual(result.gaps, ())

    def test_conflicting_cursors_leave_experiment_status_unknown(self):
        for count in (0, 500, 501):
            with self.subTest(count=count):
                rows = [cursor(10), cursor(11, lineage="lineage-b")]
                rows += [accepted(rev, START + 1) for rev in range(1, count + 1)]
                result = analyze(rows)
                self.assertTrue(result.cursor_conflict)
                self.assertIsNone(result.pre_cursor)
                self.assertIsNone(result.end_cut)
                self.assertEqual(result.missed_revisions, ())
                self.assertIsNone(result.within_proposed_experiment)
                self.assertIsNone(result.exceeded_proposed_experiment)

    def test_conflicting_observation_order_is_deterministic(self):
        rows = [
            cursor(20), accepted(21, START + 1, editor=1),
            accepted(21, START + 2, editor=2),
        ]
        forward, reverse = analyze(rows), analyze(reversed(rows))
        self.assertEqual(forward.conflicts, reverse.conflicts)
        self.assertEqual(forward.missed_revisions, reverse.missed_revisions)
        self.assertIsNone(forward.end_cut)
        self.assertIsNone(reverse.end_cut)


if __name__ == "__main__":
    unittest.main()
