"""Focused synthetic checks for per-board T12 pressure-phase diagnostics."""

import unittest

from scripts.verification.t12_board_skew import Board, Observation, Phase, summarize_board_skew


BUSY = Board("guild-a", "board-busy")
SAME = Board("guild-a", "board-control")
OTHER = Board("guild-z", "board-control")
PHASES = (
    Phase("before", 0, 10),
    Phase("during", 10, 20),
    Phase("after", 20, 30),
)


def obs(board, offered, completed=None, succeeded=None):
    return Observation(board.guild_id, board.board_id, offered, completed, succeeded)


def board_result(result, phase, board):
    return next(item for item in result["phases"][phase]["boards"]
                if item["board"] == {"guild_id": board.guild_id, "board_id": board.board_id})


class BoardSkewTests(unittest.TestCase):
    def run_summary(self, rows, *, phases=PHASES, busy=BUSY, controls=(SAME, OTHER)):
        return summarize_board_skew(rows, busy_board=busy, control_boards=controls, phases=phases)

    def test_scoped_identifier_collision_stays_separate_across_guilds(self):
        rows = [obs(BUSY, 11, 12, True), obs(SAME, 11, 14, True), obs(OTHER, 11, 19, True)]
        result = self.run_summary(rows)
        self.assertEqual([item["board"]["guild_id"] for item in result["phases"]["during"]["boards"]],
                         ["guild-a", "guild-a", "guild-z"])
        self.assertEqual(board_result(result, "during", SAME)["success_latency_ms"]["p50"], 0.000003)
        self.assertEqual(board_result(result, "during", OTHER)["success_latency_ms"]["p50"], 0.000008)

    def test_unequal_volumes_and_boundary_completion_keep_offer_phase(self):
        rows = [
            obs(BUSY, 9, 11, True),  # offered before pressure; completes during it
            obs(BUSY, 10, 22, True), # offered during pressure; completes after it
            obs(BUSY, 11),
            obs(SAME, 11, 13, True),
            obs(OTHER, 11, 12, True),
            obs(OTHER, 12, 13, False),
        ]
        result = self.run_summary(rows)
        before = board_result(result, "before", BUSY)
        during = board_result(result, "during", BUSY)
        self.assertEqual((before["offered"], before["completed"], before["successful"]), (1, 1, 1))
        self.assertEqual((during["offered"], during["completed"], during["incomplete"]), (2, 1, 1))
        self.assertEqual(during["success_latency_ms"]["p50"], 0.000012)
        self.assertEqual(result["phases"]["after"]["aggregate"]["offered"], 0)
        self.assertIn("idle_no_offers", board_result(result, "after", BUSY)["evidence_gaps"])

    def test_healthy_aggregate_preserves_idle_control_gap(self):
        rows = [obs(BUSY, 11, 12, True), obs(BUSY, 12, 13, True), obs(OTHER, 11, 12, True)]
        result = self.run_summary(rows)
        during = result["phases"]["during"]
        self.assertEqual((during["aggregate"]["offered"], during["aggregate"]["completed"]), (3, 3))
        self.assertIn("idle_no_offers", board_result(result, "during", SAME)["evidence_gaps"])
        self.assertEqual(board_result(result, "during", SAME)["success_latency_ms"]["sample_count"], 0)

    def test_incomplete_control_is_retained_as_gap(self):
        result = self.run_summary([obs(BUSY, 11, 12, True), obs(SAME, 11)])
        control = board_result(result, "during", SAME)
        self.assertEqual((control["offered"], control["completed"], control["incomplete"]), (1, 0, 1))
        self.assertIn("incomplete_offers", control["evidence_gaps"])

    def test_overlapping_or_noncontiguous_phases_are_rejected(self):
        overlap = (Phase("before", 0, 11), Phase("during", 10, 20), Phase("after", 20, 30))
        with self.assertRaisesRegex(ValueError, "phases overlap"):
            self.run_summary([], phases=overlap)
        gap = (Phase("before", 0, 10), Phase("during", 11, 20), Phase("after", 20, 30))
        with self.assertRaisesRegex(ValueError, "contiguous"):
            self.run_summary([], phases=gap)

    def test_requires_same_guild_and_different_guild_controls(self):
        with self.assertRaisesRegex(ValueError, "same-guild"):
            self.run_summary([], controls=(OTHER, Board("guild-z", "another")))
        with self.assertRaisesRegex(ValueError, "different-guild"):
            self.run_summary([], controls=(SAME, Board("guild-a", "third")))

    def test_rejects_duplicate_scoped_board_and_invalid_completion(self):
        with self.assertRaisesRegex(ValueError, "duplicate scoped board"):
            self.run_summary([], controls=(SAME, SAME))
        with self.assertRaisesRegex(ValueError, "completion precedes offer"):
            self.run_summary([obs(BUSY, 12, 11, True)])
        with self.assertRaisesRegex(ValueError, "requires boolean"):
            self.run_summary([obs(BUSY, 12, 13)])


if __name__ == "__main__":
    unittest.main()
