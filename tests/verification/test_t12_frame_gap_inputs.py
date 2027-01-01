"""Synthetic input-to-frame opportunity accounting tests for T12."""

import unittest

from scripts.verification.t12_frame_gap_inputs import (
    InputObservation,
    match_inputs_to_frames,
)
from scripts.verification.t12_frame_stalls import FrameObservation, VisibilityInterval


def user_input(timestamp, span="foreground", epoch=0):
    return InputObservation(timestamp, span, epoch)


def frame(timestamp, span="foreground", epoch=0):
    return FrameObservation(timestamp, span, epoch)


def interval(start, end, span="foreground", epoch=0):
    return VisibilityInterval(start, end, span, epoch)


class FrameGapInputTests(unittest.TestCase):
    def test_rapid_pen_inputs_share_the_next_callback_and_remain_in_denominator(self):
        result = match_inputs_to_frames(
            [user_input(1), user_input(2), user_input(3), user_input(11)],
            [frame(10), frame(20)], [interval(0, 30)],
        )
        self.assertEqual(result["input_count"], 4)
        self.assertEqual(result["matched_input_count"], 4)
        self.assertEqual(result["callback_counts"], [
            {"timestamp_ms": 10.0, "span": "foreground", "epoch": 0, "input_count": 3},
            {"timestamp_ms": 20.0, "span": "foreground", "epoch": 0, "input_count": 1},
        ])

    def test_epoch_reset_never_matches_across_clock_epochs(self):
        result = match_inputs_to_frames(
            [user_input(995, epoch=0), user_input(1, epoch=1)],
            [frame(1000, epoch=0), frame(5, epoch=1)],
            [interval(990, 1010, epoch=0), interval(0, 10, epoch=1)],
        )
        self.assertEqual([item["timestamp_ms"] for item in result["matches"]], [1000.0, 5.0])
        self.assertEqual([item["epoch"] for item in result["matches"]], [0, 1])

    def test_visibility_transition_censors_callback_and_separates_missing_coverage(self):
        result = match_inputs_to_frames(
            [user_input(5), user_input(25)],
            [frame(20, "background")],
            [interval(0, 10, "foreground"), interval(10, 30, "background")],
        )
        self.assertEqual(result["unmatched"], {
            "visibility_cut_short": 1,
            "missing_callback_coverage": 1,
            "equal_timestamp_order_unknown": 0,
        })
        self.assertEqual(result["input_count"], 2)
        self.assertEqual(result["unmatched_input_count"], 2)

    def test_equal_timestamps_are_not_ordered_as_input_before_callback(self):
        result = match_inputs_to_frames(
            [user_input(10)], [frame(10)], [interval(0, 20)],
        )
        self.assertEqual(result["unmatched"]["equal_timestamp_order_unknown"], 1)
        self.assertEqual(result["matched_input_count"], 0)

    def test_long_callback_gap_maps_inputs_to_later_callback_without_latency_claim(self):
        result = match_inputs_to_frames(
            [user_input(100), user_input(500)],
            [frame(0), frame(1000)], [interval(0, 1200)],
        )
        self.assertEqual([match["timestamp_ms"] for match in result["matches"]], [1000.0, 1000.0])
        self.assertIn("opportunity for feedback", result["interpretation"])
        self.assertIn("no actual paint latency", result["interpretation"])

    def test_interval_with_no_observations_is_missing_coverage(self):
        result = match_inputs_to_frames(
            [user_input(5)], [], [interval(0, 10)],
        )
        self.assertEqual(result["unmatched"]["missing_callback_coverage"], 1)

    def test_adjacent_visibility_intervals_are_continuous(self):
        result = match_inputs_to_frames(
            [user_input(9)], [frame(10)], [interval(0, 10), interval(10, 20)],
        )
        self.assertEqual(result["matched_input_count"], 1)

    def test_unsorted_inputs_and_observations_are_sorted_for_sweep(self):
        result = match_inputs_to_frames(
            [user_input(9), user_input(1)], [frame(20), frame(10)], [interval(0, 30)],
        )
        self.assertEqual([m["input_timestamp_ms"] for m in result["matches"]], [1.0, 9.0])

    def test_invalid_and_oversized_inputs_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "finite timestamp"):
            match_inputs_to_frames([user_input(float("nan"))], [], [])
        with self.assertRaisesRegex(ValueError, "unknown visibility span"):
            match_inputs_to_frames([user_input(0, "unknown")], [], [])
        with self.assertRaisesRegex(ValueError, "at most"):
            match_inputs_to_frames([user_input(i) for i in range(16385)], [], [])


if __name__ == "__main__":
    unittest.main()
