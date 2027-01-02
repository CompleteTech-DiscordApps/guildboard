"""Synthetic tests for render-frame sequence coverage (GB-T12.04.01)."""

import unittest

from scripts.verification.t12_render_frame_coverage import (
    CaptureEnd,
    CaptureStart,
    FrameObservation,
    VisibilityTransition,
    summarize_frame_coverage,
)


def start(capture_id="a", timestamp=0, sequence=0, cohort="desktop", visibility="foreground"):
    return CaptureStart(capture_id, timestamp, sequence, cohort, visibility)


def frame(sequence, timestamp, duration=10, capture_id="a"):
    return FrameObservation(capture_id, sequence, timestamp, duration)


def end(capture_id="a", timestamp=30, sequence=4):
    return CaptureEnd(capture_id, timestamp, sequence)


class RenderFrameCoverageTests(unittest.TestCase):
    def summarize(self, starts, frames, transitions=(), ends=(), threshold=16):
        return summarize_frame_coverage(
            starts, frames, transitions, ends, long_frame_threshold_ms=threshold
        )

    def test_continuous_trace_has_complete_coverage_and_duration_counts(self):
        result = self.summarize(
            [start()], [frame(1, 8), frame(2, 16, 20), frame(3, 24)], ends=[end()]
        )
        capture = result["captures"][0]
        self.assertEqual(capture["coverage"], "complete")
        self.assertFalse(capture["incomplete_coverage"])
        self.assertEqual(capture["observed_duration_count"], 3)
        self.assertEqual(capture["long_frame_count"], 1)
        self.assertEqual(result["cohorts"]["desktop"]["observed_duration_count"], 3)

    def test_leading_interior_and_trailing_missing_sequences_are_separate(self):
        result = self.summarize(
            [start()], [frame(2, 10), frame(4, 20)], ends=[end(timestamp=30, sequence=7)]
        )
        gaps = result["captures"][0]["gaps"]
        self.assertEqual([(g["kind"], g["count"]) for g in gaps],
                         [("leading", 1), ("interior", 1), ("trailing", 2)])
        desktop = result["cohorts"]["desktop"]
        self.assertEqual((desktop["missing_leading"], desktop["missing_interior"], desktop["missing_trailing"]),
                         (1, 1, 2))

    def test_repeated_sequence_is_reported_without_losing_observed_durations(self):
        result = self.summarize(
            [start()], [frame(1, 5), frame(1, 6, 22), frame(2, 10)], ends=[end()]
        )
        capture = result["captures"][0]
        self.assertEqual(capture["duplicate_sequence_numbers"], [1])
        self.assertEqual(capture["observed_duration_count"], 3)
        self.assertEqual(capture["long_frame_count"], 1)
        self.assertEqual(capture["coverage"], "duplicate_sequence_numbers")
        self.assertTrue(capture["incomplete_coverage"])

    def test_recorder_restart_is_a_new_capture_with_independent_sequence_space(self):
        result = self.summarize(
            [start("first", 0, 0), start("restart", 100, 0, "mobile")],
            [frame(1, 5, capture_id="first"), frame(1, 105, capture_id="restart")],
            ends=[end("first", 10, 2), end("restart", 110, 2)],
        )
        self.assertEqual([row["capture_id"] for row in result["captures"]], ["first", "restart"])
        self.assertEqual([row["coverage"] for row in result["captures"]], ["complete", "complete"])
        self.assertEqual(result["cohorts"]["desktop"]["observed_duration_count"], 1)
        self.assertEqual(result["cohorts"]["mobile"]["observed_duration_count"], 1)

    def test_missing_final_marker_flags_incomplete_without_inventing_trailing_gap(self):
        result = self.summarize([start()], [frame(1, 10), frame(3, 20)])
        capture = result["captures"][0]
        self.assertEqual(capture["coverage"], "missing_end_marker")
        self.assertTrue(capture["incomplete_coverage"])
        self.assertEqual([(g["kind"], g["count"]) for g in capture["gaps"]], [("interior", 1)])

    def test_gap_touching_equal_timestamp_transition_is_uncertain(self):
        result = self.summarize(
            [start()], [frame(1, 10), frame(3, 20)],
            transitions=[VisibilityTransition("a", 10, "background"),
                         VisibilityTransition("a", 10, "picture_in_picture")],
            ends=[end(timestamp=30, sequence=4)],
        )
        gap = result["captures"][0]["gaps"][0]
        self.assertEqual(gap["attribution"], "uncertain")
        self.assertEqual(result["uncertain_gaps"], {"missing_sequence_count": 1, "gap_count": 1})
        self.assertEqual(result["cohorts"]["desktop"]["missing_interior"], 0)
        intervals = result["captures"][0]["visibility_intervals"]
        self.assertEqual([(row["start_ms"], row["end_ms"]) for row in intervals],
                         [(0, 10), (10, 10), (10, 30)])

    def test_two_independent_captures_keep_cohort_and_counts_isolated(self):
        result = self.summarize(
            [start("desktop"), start("mobile", 100, 0, "mobile")],
            [frame(1, 8, capture_id="desktop"), frame(2, 16, capture_id="desktop"),
             frame(1, 108, 30, capture_id="mobile")],
            ends=[end("desktop", 24, 3), end("mobile", 116, 2)],
        )
        self.assertEqual(result["cohorts"]["desktop"]["observed_duration_count"], 2)
        self.assertEqual(result["cohorts"]["mobile"]["observed_duration_count"], 1)
        self.assertEqual(result["cohorts"]["mobile"]["long_frame_count"], 1)
        self.assertEqual([row["coverage"] for row in result["captures"]], ["complete", "complete"])

    def test_invalid_marker_order_and_unknown_capture_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "must follow"):
            self.summarize([start(timestamp=10)], [], ends=[end(timestamp=5, sequence=2)])
        with self.assertRaisesRegex(ValueError, "start marker"):
            self.summarize([start()], [frame(1, 10, capture_id="other")])


if __name__ == "__main__":
    unittest.main()
