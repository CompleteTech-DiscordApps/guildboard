"""Focused tests for bounded synthetic T12 payload throughput accounting."""

import unittest
from unittest.mock import patch

from scripts.verification.t12_offered_schedule import Offer
from scripts.verification.t12_payload_throughput import (
    TimedObservation,
    measure_payload_throughput,
)


def offer(guild, board, editor, sequence, deadline, size=10, operation="modify"):
    return Offer(deadline, guild, board, editor, sequence, operation, size)


def observed(item, timestamp, outcome="started"):
    return TimedObservation(item, timestamp, outcome)


class PayloadThroughputTests(unittest.TestCase):
    def measure(self, schedule, starts=(), completions=(), windows=((0, 10), (10, 15)), drain=(15, 20)):
        return measure_payload_throughput(schedule, starts, completions, windows, drain)

    def test_each_stage_uses_its_own_half_open_timestamp_and_partial_duration(self):
        a = offer(0, 0, 0, 0, 1, 11)
        b = offer(0, 0, 0, 1, 10, 7)
        result = self.measure(
            [a, b],
            [observed(a, 10), observed(b, 14)],
            [observed(a, 14, "succeeded"), observed(b, 16, "succeeded")],
        )
        first, partial = result["windows"]
        self.assertEqual([first["duration_ns"], partial["duration_ns"]], [10, 5])
        self.assertEqual(first["offered"], {"count": 1, "payload_bytes": 11})
        self.assertEqual(first["started"], {"count": 0, "payload_bytes": 0})
        self.assertEqual(first["completed"], {"count": 0, "payload_bytes": 0})
        self.assertEqual(partial["started"], {"count": 2, "payload_bytes": 18})
        self.assertEqual(partial["offered"], {"count": 1, "payload_bytes": 7})
        self.assertEqual(partial["completed"], {"count": 1, "payload_bytes": 11})
        self.assertEqual(result["drain"]["duration_ns"], 5)
        self.assertEqual(result["drain"]["completed"], {"count": 1, "payload_bytes": 7})

    def test_simultaneous_completions_and_repeated_sequences_across_boards(self):
        left = offer(0, 0, 2, 8, 1, 13)
        right = offer(0, 1, 2, 8, 1, 17)
        result = self.measure(
            [left, right],
            [observed(left, 2), observed(right, 2)],
            [observed(right, 9, "succeeded"), observed(left, 9, "succeeded")],
            windows=((0, 10),),
            drain=(10, 12),
        )
        self.assertEqual(result["windows"][0]["started"], {"count": 2, "payload_bytes": 30})
        self.assertEqual(result["windows"][0]["completed"], {"count": 2, "payload_bytes": 30})

    def test_unsuccessful_outcomes_are_preserved_but_not_counted_as_success(self):
        a = offer(0, 0, 0, 0, 1, 21)
        b = offer(0, 0, 0, 1, 2, 8)
        result = self.measure(
            [a, b],
            [observed(a, 3), observed(b, 3)],
            [observed(a, 8, "timeout"), observed(b, 8, "succeeded")],
            windows=((0, 10),),
            drain=(10, 12),
        )
        bucket = result["windows"][0]
        self.assertEqual(bucket["completed"], {"count": 1, "payload_bytes": 8})
        self.assertEqual(bucket["completion_outcomes"], {"succeeded": 1, "timeout": 1})
        self.assertEqual(result["completion_outcomes"], {"succeeded": 1, "timeout": 1})
        self.assertEqual(result["scheduled_payload_bytes"], 29)

    def test_unmatched_attempts_are_reported_and_do_not_change_schedule_totals(self):
        scheduled = offer(0, 0, 0, 4, 1, 5)
        outsider = offer(0, 1, 0, 4, 1, 100)
        result = self.measure(
            [scheduled],
            [observed(scheduled, 2), observed(outsider, 3)],
            [observed(outsider, 8, "lost")],
            windows=((0, 10),),
            drain=(10, 12),
        )
        self.assertEqual(result["windows"][0]["offered"], {"count": 1, "payload_bytes": 5})
        self.assertEqual(result["windows"][0]["started"], {"count": 1, "payload_bytes": 5})
        self.assertEqual(result["unmatched"]["starts"], 1)
        self.assertEqual(result["unmatched"]["completions"], 1)
        self.assertEqual(result["unmatched_completion_outcomes"], {"lost": 1})

    def test_duplicate_observations_and_duplicate_schedule_identity_are_rejected(self):
        a = offer(0, 0, 0, 0, 1)
        with self.assertRaisesRegex(ValueError, "duplicate start observation"):
            self.measure([a], [observed(a, 2), observed(a, 3)])
        with self.assertRaisesRegex(ValueError, "duplicate completion observation"):
            self.measure([a], completions=[observed(a, 2, "succeeded"), observed(a, 3, "timeout")])
        with self.assertRaisesRegex(ValueError, "duplicate scheduled identity"):
            self.measure([a, a])

    def test_mismatched_full_offer_is_unmatched(self):
        a = offer(0, 0, 0, 0, 1, 5)
        changed = offer(0, 0, 0, 0, 1, 50)
        result = self.measure(
            [a], [observed(changed, 2)], [], windows=((0, 10),), drain=(10, 12)
        )
        self.assertEqual(result["unmatched"]["starts"], 1)
        self.assertEqual(result["windows"][0]["started"], {"count": 0, "payload_bytes": 0})

    def test_rejects_overlapping_windows_invalid_outcomes_and_unbounded_rows(self):
        a = offer(0, 0, 0, 0, 1)
        with self.assertRaisesRegex(ValueError, "windows"):
            self.measure([a], windows=((0, 10), (9, 12)))
        with self.assertRaisesRegex(ValueError, "drain"):
            self.measure([a], windows=((0, 10),), drain=(9, 12))
        with self.assertRaisesRegex(ValueError, "outcome"):
            self.measure([a], completions=[observed(a, 2, "" )])
        with patch("scripts.verification.t12_payload_throughput.MAX_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "too many"):
                self.measure([], starts=(observed(offer(0, 0, 0, i, 1), 2) for i in range(2)))

    def test_payload_sizes_are_exact_and_no_wire_size_is_inferred(self):
        a = offer(0, 0, 0, 0, 1, 1024)
        result = self.measure([a], [observed(a, 2)], [observed(a, 3, "succeeded")])
        self.assertEqual(result["windows"][0]["offered"]["payload_bytes"], 1024)
        self.assertNotIn("wire_bytes", result)
        self.assertNotIn("wire_bytes", result["windows"][0])


if __name__ == "__main__":
    unittest.main()
