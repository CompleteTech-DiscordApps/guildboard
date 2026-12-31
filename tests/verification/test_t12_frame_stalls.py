"""Synthetic unit tests for frame callback continuity (GB-T12.04.01.T1)."""

import unittest

from scripts.verification.t12_frame_stalls import (
    FrameObservation,
    VisibilityInterval,
    summarize_frame_continuity,
)


def frame(timestamp, span="foreground", epoch=0):
    return FrameObservation(timestamp, span, epoch)


def interval(start, end, span="foreground", epoch=0):
    return VisibilityInterval(start, end, span, epoch)


class FrameContinuityTests(unittest.TestCase):
    def test_fractional_cadence_counts_excess_gap_duration(self):
        result = summarize_frame_continuity(
            [frame(0), frame(16.75), frame(50.25)], [interval(0, 50.25)],
            expected_cadence_ms=16.75,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["longest_gap_ms"], 33.5)
        self.assertEqual(observed["stall_count"], 1)
        self.assertEqual(observed["stall_duration_ms"], 16.75)

    def test_exactly_adjacent_visibility_intervals_are_continuous(self):
        result = summarize_frame_continuity(
            [frame(0), frame(10), frame(20)], [interval(0, 10), interval(10, 20)],
            expected_cadence_ms=10,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["longest_gap_ms"], 10)
        self.assertEqual(observed["stall_count"], 0)
        self.assertEqual(len(observed["uncovered_edges"]), 1)
        self.assertEqual(observed["uncovered_edges"][0]["start_ms"], 0)
        self.assertEqual(observed["uncovered_edges"][0]["end_ms"], 0)

    def test_suspension_intervals_do_not_bridge_or_create_a_stall(self):
        result = summarize_frame_continuity(
            [frame(0), frame(1000)],
            [interval(0, 100), interval(1000, 1100)], expected_cadence_ms=20,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["longest_gap_ms"], 0)
        self.assertEqual(observed["stall_count"], 0)
        self.assertEqual(observed["stall_duration_ms"], 0)

    def test_callback_stream_pan_gap_is_visible_despite_healthy_frame_durations(self):
        # Frame durations are deliberately outside this diagnostic's input;
        # healthy measured render durations cannot hide the callback gap.
        result = summarize_frame_continuity(
            [frame(0), frame(16), frame(32), frame(1000), frame(1016)],
            [interval(0, 1016)], expected_cadence_ms=16,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["longest_gap_ms"], 968)
        self.assertEqual(observed["stall_count"], 1)
        self.assertEqual(observed["stall_duration_ms"], 952)
        self.assertIn("cause and device performance are not inferred", result["interpretation"])

    def test_missing_callbacks_report_both_uncovered_edges(self):
        result = summarize_frame_continuity([], [interval(10, 30)], expected_cadence_ms=5)
        edges = result["spans"]["foreground"]["uncovered_edges"]
        self.assertEqual(edges, [{
            "epoch": 0, "interval_start_ms": 10, "interval_end_ms": 30,
            "start_ms": 20, "end_ms": 20,
        }])

    def test_missing_final_observation_reports_end_edge_without_fabricating_stall(self):
        result = summarize_frame_continuity(
            [frame(10), frame(20)], [interval(10, 50)], expected_cadence_ms=10,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["stall_count"], 0)
        self.assertEqual(observed["uncovered_edges"][0]["end_ms"], 30)

    def test_visibility_spans_are_kept_separate(self):
        result = summarize_frame_continuity(
            [frame(0, "foreground"), frame(100, "background"),
             frame(200, "picture_in_picture")],
            [interval(0, 200, "foreground"), interval(0, 200, "background"),
             interval(0, 200, "picture_in_picture")],
            expected_cadence_ms=20,
        )
        for observed in result["spans"].values():
            self.assertEqual(observed["longest_gap_ms"], 0)
            self.assertEqual(observed["stall_count"], 0)

    def test_clock_epoch_reset_does_not_bridge_timestamps(self):
        result = summarize_frame_continuity(
            [frame(990, epoch=0), frame(1000, epoch=0), frame(0, epoch=1), frame(10, epoch=1)],
            [interval(990, 1000, epoch=0), interval(0, 10, epoch=1)],
            expected_cadence_ms=10,
        )
        observed = result["spans"]["foreground"]
        self.assertEqual(observed["longest_gap_ms"], 10)
        self.assertEqual(observed["stall_count"], 0)
        self.assertEqual([edge["epoch"] for edge in observed["uncovered_edges"]], [0, 1])

    def test_invalid_timestamps_cadence_and_chronology_are_rejected(self):
        for invalid in (float("nan"), float("inf"), -float("inf"), True):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(ValueError, "finite timestamp"):
                    summarize_frame_continuity(
                        [frame(invalid)], [interval(0, 1)], expected_cadence_ms=1
                    )
        with self.assertRaisesRegex(ValueError, "must increase within its epoch"):
            summarize_frame_continuity(
                [frame(2), frame(2)], [interval(0, 3)], expected_cadence_ms=1
            )
        for cadence in (0, -1, float("nan")):
            with self.subTest(cadence=cadence):
                with self.assertRaises(ValueError):
                    summarize_frame_continuity([], [], expected_cadence_ms=cadence)

    def test_invalid_intervals_and_span_labels_are_rejected(self):
        for bad_interval in (interval(2, 2), interval(3, 2), interval(0, float("nan")),
                             interval(0, 1, "unknown")):
            with self.subTest(bad_interval=bad_interval):
                with self.assertRaises(ValueError):
                    summarize_frame_continuity([], [bad_interval], expected_cadence_ms=1)
        with self.assertRaisesRegex(ValueError, "unknown visibility span"):
            summarize_frame_continuity(
                [frame(0, "unknown")], [], expected_cadence_ms=1
            )


if __name__ == "__main__":
    unittest.main()
