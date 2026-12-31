"""Synthetic display cadence comparisons for GB-T12.04.01.T1."""

import unittest
from itertools import product, repeat

from scripts.verification.t12_frame_cadence_shift import (
    MAX_ROWS,
    CadenceInterval,
    summarize_frame_cadence_shift,
)
from scripts.verification.t12_frame_stalls import (
    FrameObservation,
    VisibilityInterval,
    summarize_frame_continuity,
)


def frames(*times, span="foreground", epoch=0):
    return [FrameObservation(t, span, epoch) for t in times]


def visible(start, end, span="foreground", epoch=0):
    return VisibilityInterval(start, end, span, epoch)


class FrameCadenceTests(unittest.TestCase):
    def test_equivalent_60_and_120_hz_traces_keep_distinct_millisecond_gaps(self):
        for hz in (60, 120):
            with self.subTest(hz=hz):
                period = 1000 / hz
                end = 3 * period
                observations = frames(0, period, end)
                windows = [visible(0, end)]
                baseline = summarize_frame_continuity(
                    observations, windows, expected_cadence_ms=period
                )
                result = summarize_frame_cadence_shift(
                    observations, windows, [CadenceInterval(0, end, period)]
                )
                first, second = result["measured_gaps"]
                self.assertAlmostEqual(first["refresh_periods"], 1)
                self.assertAlmostEqual(second["refresh_periods"], 2)
                self.assertAlmostEqual(second["gap_ms"], 2 * period)
                self.assertEqual(result["missing_cadence_gaps"], [])
                self.assertIn("callback", result["interpretation"])
                self.assertAlmostEqual(
                    baseline["spans"]["foreground"]["longest_gap_ms"], 2 * period
                )
                self.assertEqual(baseline, summarize_frame_continuity(
                    observations, windows, expected_cadence_ms=period
                ))

    def test_same_elapsed_time_uses_observed_rate_at_each_boundary(self):
        result = summarize_frame_cadence_shift(
            frames(0, 50, 100), [visible(0, 100)],
            [CadenceInterval(50, 100, 1000 / 120), CadenceInterval(0, 50, 1000 / 60)],
        )
        slow, fast = result["measured_gaps"]
        self.assertAlmostEqual(slow["refresh_periods"], 3)
        self.assertAlmostEqual(fast["refresh_periods"], 6)

    def test_changes_inside_gap_clip_both_edges_and_retain_fractions(self):
        result = summarize_frame_cadence_shift(
            frames(5, 22), [visible(0, 30)],
            [CadenceInterval(15, 30, 8), CadenceInterval(0, 10, 10),
             CadenceInterval(10, 15, 4)],
        )
        self.assertEqual(result["measured_gaps"], [{
            "epoch": 0, "span": "foreground", "start_ms": 5, "end_ms": 22,
            "gap_ms": 17, "refresh_periods": 5 / 10 + 5 / 4 + 7 / 8,
        }])

    def test_missing_start_middle_end_and_whole_gaps_have_no_period_estimate(self):
        result = summarize_frame_cadence_shift(
            frames(0, 10, 20, 30, 40, 50), [visible(0, 50)],
            [CadenceInterval(2, 12, 5), CadenceInterval(16, 26, 10),
             CadenceInterval(40, 50, 5)],
        )
        gaps = result["missing_cadence_gaps"]
        self.assertEqual([(g["start_ms"], g["end_ms"], g["missing_ms"]) for g in gaps],
                         [(0, 10, 2), (10, 20, 4), (20, 30, 4), (30, 40, 10)])
        for gap in gaps:
            self.assertNotIn("refresh_periods", gap)
        measured, = result["measured_gaps"]
        self.assertEqual((measured["start_ms"], measured["refresh_periods"]), (40, 2))

    def test_all_four_slice_combinations_match_per_slice_accounting(self):
        # Use unit slices as a reference independent of interval merging.
        for periods in product((None, 2, 4), repeat=4):
            with self.subTest(periods=periods):
                timeline = [CadenceInterval(i, i + 1, p) for i, p in enumerate(periods)
                            if p is not None]
                result = summarize_frame_cadence_shift(frames(0, 4), [visible(0, 4)], timeline)
                if None in periods:
                    self.assertEqual(result["measured_gaps"], [])
                    gap, = result["missing_cadence_gaps"]
                    self.assertEqual(gap["missing_ms"], periods.count(None))
                else:
                    self.assertEqual(result["missing_cadence_gaps"], [])
                    gap, = result["measured_gaps"]
                    self.assertEqual(gap["refresh_periods"], sum(1 / p for p in periods))

    def test_visibility_must_cover_the_entire_callback_gap(self):
        for windows in ([], [visible(1, 10)], [visible(0, 9)], [visible(0, 10, epoch=1)],
                        [visible(0, 10, "picture_in_picture")]):
            with self.subTest(windows=windows):
                result = summarize_frame_cadence_shift(
                    frames(0, 10), windows, [CadenceInterval(0, 10, 1)]
                )
                self.assertEqual(result["measured_gaps"], [])
                self.assertEqual(result["missing_cadence_gaps"], [])

    def test_unrepresentable_period_counts_do_not_become_zero_or_infinite(self):
        for end, period in ((1, 1e-320), (1e-320, 1e100)):
            with self.subTest(end=end, period=period), self.assertRaises(ValueError):
                summarize_frame_cadence_shift(
                    frames(0, end), [visible(0, end)], [CadenceInterval(0, end, period)]
                )

    def test_empty_cadence_never_defaults_to_a_rate(self):
        result = summarize_frame_cadence_shift(frames(3, 8), [visible(0, 10)], [])
        self.assertEqual(result["measured_gaps"], [])
        self.assertEqual(result["missing_cadence_gaps"], [{
            "epoch": 0, "span": "foreground", "start_ms": 3, "end_ms": 8,
            "gap_ms": 5, "missing_ms": 5,
        }])

    def test_transition_and_suspension_break_adjacency_even_without_callbacks(self):
        windows = [visible(0, 10), visible(10, 30, "background"), visible(30, 40),
                   visible(50, 60), visible(60, 70, "picture_in_picture")]
        for hidden in ([], frames(15, 25, span="background")):
            with self.subTest(hidden=hidden):
                result = summarize_frame_cadence_shift(
                    frames(0, 10) + hidden + frames(30, 40, 50)
                    + frames(60, 70, span="picture_in_picture"),
                    windows, [CadenceInterval(0, 70, 10)],
                )
                self.assertEqual([(g["span"], g["start_ms"], g["end_ms"])
                                  for g in result["measured_gaps"]],
                                 [("foreground", 0, 10), ("foreground", 30, 40),
                                  ("picture_in_picture", 60, 70)])
                self.assertEqual(result["missing_cadence_gaps"], [])

    def test_intervening_callback_cannot_be_filtered_out_to_form_a_pair(self):
        result = summarize_frame_cadence_shift(
            frames(0) + frames(5, span="background") + frames(10),
            [visible(0, 10)], [CadenceInterval(0, 10, 1)],
        )
        self.assertEqual(result["measured_gaps"], [])
        self.assertEqual(result["missing_cadence_gaps"], [])

    def test_clock_reset_isolates_both_callbacks_and_cadence(self):
        result = summarize_frame_cadence_shift(
            frames(0, 10) + frames(0, 10, 20, epoch=1),
            [visible(0, 20, epoch=1), visible(0, 20)],
            [CadenceInterval(0, 20, 10), CadenceInterval(0, 10, 5, epoch=1)],
        )
        self.assertEqual([(g["epoch"], g["refresh_periods"]) for g in result["measured_gaps"]],
                         [(0, 1), (1, 2)])
        gap, = result["missing_cadence_gaps"]
        self.assertEqual((gap["epoch"], gap["start_ms"], gap["missing_ms"]), (1, 10, 10))

    def test_consistent_overlaps_and_touching_windows_count_once(self):
        windows = [visible(8, 20), visible(0, 5), visible(5, 10)]
        cadence = [CadenceInterval(5, 20, 8), CadenceInterval(0, 12, 8),
                   CadenceInterval(2, 4, 8)]
        result = summarize_frame_cadence_shift(iter(frames(0, 20)), iter(windows), iter(cadence))
        gap, = result["measured_gaps"]
        self.assertEqual(gap["refresh_periods"], 2.5)
        self.assertEqual(result, summarize_frame_cadence_shift(
            frames(0, 20), reversed(windows), reversed(cadence)
        ))

    def test_conflicting_intervals_rejected_even_without_callbacks(self):
        outer = CadenceInterval(0, 20, 10)
        for other in (CadenceInterval(0, 20, 5), CadenceInterval(5, 10, 5),
                      CadenceInterval(15, 25, 5)):
            with self.subTest(other=other), self.assertRaisesRegex(ValueError, "overlap"):
                summarize_frame_cadence_shift([], [], [other, outer])
        with self.assertRaisesRegex(ValueError, "overlap"):
            summarize_frame_cadence_shift([], [visible(0, 20), visible(5, 10, "background")], [])

    def test_invalid_periods_timestamps_spans_and_epochs_are_rejected(self):
        for bad in (0, -1, True, None, float("nan"), float("inf"), 10**400):
            with self.subTest(period=bad), self.assertRaises(ValueError):
                summarize_frame_cadence_shift([], [], [CadenceInterval(0, 10, bad)])
        for observation in (None, FrameObservation(0, "other"), FrameObservation(0, "foreground", -1),
                            FrameObservation(float("nan"), "background")):
            with self.subTest(observation=observation), self.assertRaises(ValueError):
                summarize_frame_cadence_shift([observation], [], [])
        for window in (None, visible(1, 1), visible(2, 1), visible(0, 1, "unknown"),
                       visible(False, 1), visible(0, 1, epoch=True)):
            with self.subTest(window=window), self.assertRaises(ValueError):
                summarize_frame_cadence_shift([], [window], [])
        for interval in (None, CadenceInterval(0, 0, 1), CadenceInterval(5, 1, 1),
                         CadenceInterval(0, float("inf"), 1), CadenceInterval(0, 10, 1, -1)):
            with self.subTest(interval=interval), self.assertRaises(ValueError):
                summarize_frame_cadence_shift([], [], [interval])

    def test_duplicate_or_decreasing_time_requires_an_explicit_epoch_change(self):
        for end in (1, 2):
            with self.subTest(end=end), self.assertRaisesRegex(ValueError, "increase"):
                summarize_frame_cadence_shift(frames(2, end), [], [])

    def test_input_limits_apply_to_each_iterable_before_merging(self):
        for index, row in enumerate((FrameObservation(0, "foreground"), visible(0, 1),
                                     CadenceInterval(0, 1, 1))):
            inputs = [[], [], []]
            inputs[index] = repeat(row, MAX_ROWS + 1)
            with self.subTest(index=index), self.assertRaisesRegex(ValueError, "too many"):
                summarize_frame_cadence_shift(*inputs)


if __name__ == "__main__":
    unittest.main()
