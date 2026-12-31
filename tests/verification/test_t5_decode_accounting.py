"""Focused tests for the pure synthetic incremental decode observer."""

import unittest

from scripts.verification.t5_decode_accounting import (
    DecodeBounds,
    DecodeProgress,
    account_decode,
)


class DecodeAccountingTests(unittest.TestCase):
    def setUp(self):
        self.bounds = DecodeBounds(64, 64, 128, 4096, 8)

    def test_one_row_and_exact_limits_complete(self):
        result = account_decode(
            4, 1, 4, 1, DecodeBounds(4, 1, 1, 4, 1),
            [DecodeProgress(1, 4, 1, complete=True)],
        )
        self.assertEqual((result.outcome, result.expected_rows, result.expected_bytes),
                         ("complete", 1, 4))

    def test_stride_padding_counts_in_decoded_bytes(self):
        result = account_decode(3, 2, 5, 1, self.bounds,
                                [DecodeProgress(2, 10, 1, complete=True)])
        self.assertEqual((result.outcome, result.expected_rows, result.expected_bytes),
                         ("complete", 2, 10))

    def test_repeated_frame_dimensions_accumulate_rows_and_bytes(self):
        result = account_decode(
            3, 2, 4, 3, self.bounds,
            [DecodeProgress(2, 8, 1), DecodeProgress(4, 16, 2),
             DecodeProgress(6, 24, 3, complete=True)],
        )
        self.assertEqual((result.outcome, result.expected_rows, result.expected_bytes,
                          result.expected_frames), ("complete", 6, 24, 3))

    def test_first_observation_over_the_envelope_is_reported(self):
        bounds = DecodeBounds(4, 4, 4, 12, 2)
        result = account_decode(
            4, 2, 4, 2, bounds,
            [DecodeProgress(2, 8, 1), DecodeProgress(4, 16, 2)],
        )
        self.assertEqual((result.outcome, result.first_exceeded_index, result.reason),
                         ("limit_exhausted", 1, "progress_exceeds_bound"))

    def test_declared_dimension_limit_is_reported_before_progress(self):
        result = account_decode(5, 1, 5, 1, DecodeBounds(4, 4, 4, 20, 2), [])
        self.assertEqual((result.outcome, result.first_exceeded_index),
                         ("limit_exhausted", None))

    def test_exact_bounds_are_allowed(self):
        result = account_decode(
            4, 2, 4, 2, DecodeBounds(4, 2, 4, 16, 2),
            [DecodeProgress(4, 16, 2, complete=True)],
        )
        self.assertEqual(result.outcome, "complete")

    def test_large_products_use_exact_integer_accounting(self):
        huge = 10**100
        result = account_decode(huge, huge, huge + 7, huge,
                                DecodeBounds(huge, huge, huge**2, (huge + 7) * huge**2, huge),
                                [DecodeProgress(huge**2, (huge + 7) * huge**2,
                                                huge, complete=True)])
        self.assertEqual(result.expected_bytes, (huge + 7) * huge**2)
        self.assertEqual(result.outcome, "complete")

    def test_nonmonotone_progress_is_rejected(self):
        for observations in (
            [DecodeProgress(2, 8, 1), DecodeProgress(1, 8, 1)],
            [DecodeProgress(2, 8, 1), DecodeProgress(2, 7, 1)],
            [DecodeProgress(2, 8, 1), DecodeProgress(2, 8, 0)],
        ):
            with self.subTest(observations=observations), self.assertRaises(ValueError):
                account_decode(4, 2, 4, 2, self.bounds, observations)

    def test_cancellation_before_last_row_is_truncated(self):
        result = account_decode(4, 2, 4, 1, self.bounds,
                                [DecodeProgress(1, 4, 0, cancelled=True)])
        self.assertEqual((result.outcome, result.reason), ("truncated", "cancelled"))

    def test_completion_with_wrong_totals_and_totals_without_flag_are_contradictory(self):
        early = account_decode(4, 2, 4, 1, self.bounds,
                               [DecodeProgress(1, 4, 0, complete=True)])
        missing_flag = account_decode(4, 1, 4, 1, self.bounds,
                                      [DecodeProgress(1, 4, 1)])
        self.assertEqual((early.outcome, early.reason),
                         ("contradictory_completion", "completion_mismatch"))
        self.assertEqual((missing_flag.outcome, missing_flag.reason),
                         ("contradictory_completion", "totals_without_completion"))

    def test_bounds_must_be_explicit_positive_integer_values(self):
        for bounds in (None, DecodeBounds(0, 1, 1, 1, 1),
                       DecodeBounds(True, 1, 1, 1, 1),
                       DecodeBounds(1, 1, 1, 1, float("inf"))):
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                account_decode(1, 1, 1, 1, bounds, [])

    def test_dimensions_and_progress_cannot_be_malformed(self):
        for args in ((True, 1, 1, 1), (1, 1, 0, 1), (1, 1, 1, -1), (4, 1, 3, 1)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                account_decode(*args, self.bounds, [])
        with self.assertRaises(ValueError):
            account_decode(1, 1, 1, 1, self.bounds, [DecodeProgress(-1, 0, 0)])


if __name__ == "__main__":
    unittest.main()
