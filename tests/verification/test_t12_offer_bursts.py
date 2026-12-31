"""Focused tests for bounded rolling bursts in the synthetic offered schedule."""

import random
import unittest

from scripts.verification.t12_offer_bursts import measure_bursts
from scripts.verification.t12_offered_schedule import Offer


def offer(deadline, guild=0, board=0, payload=1, sequence=0):
    return Offer(deadline, guild, board, 0, sequence, "modify", payload)


def brute_force(offers, duration):
    starts = sorted({item.deadline_ns for item in offers})
    windows = []
    for start in starts:
        rows = [item for item in offers if start <= item.deadline_ns < start + duration]
        windows.append((start, rows))
    if not windows:
        return (None, 0, 0, ()), (None, 0, 0, ())

    def peak(metric):
        best_value = max(metric(rows) for _, rows in windows)
        start, rows = next((start, rows) for start, rows in windows if metric(rows) == best_value)
        return (
            start,
            len(rows),
            sum(row.payload_bytes for row in rows),
            tuple(sorted({(row.guild_index, row.board_index) for row in rows})),
        )

    return peak(len), peak(lambda rows: sum(row.payload_bytes for row in rows))


class OfferBurstTests(unittest.TestCase):
    def test_boundaries_ties_variable_payload_and_guild_scoped_boards(self):
        rows = [
            offer(0, 0, 2, 3, 0),
            offer(0, 1, 2, 8, 1),
            offer(0, 0, 2, 2, 2),
            offer(4, 0, 3, 2, 3),
            offer(5, 1, 4, 20, 4),
        ]
        result = measure_bursts(rows, [4])[0]
        self.assertEqual(result.count_peak.start_ns, 0)
        self.assertEqual((result.count_peak.offer_count, result.count_peak.payload_bytes), (3, 13))
        self.assertEqual(result.count_peak.boards, ((0, 2), (1, 2)))
        self.assertEqual(result.byte_peak.start_ns, 4)
        self.assertEqual((result.byte_peak.offer_count, result.byte_peak.payload_bytes), (2, 22))
        self.assertEqual(result.byte_peak.boards, ((0, 3), (1, 4)))

    def test_empty_and_singleton_schedules(self):
        empty = measure_bursts([], [1, 3])
        self.assertEqual(len(empty), 2)
        for summary in empty:
            self.assertIsNone(summary.count_peak.start_ns)
            self.assertEqual(summary.count_peak.offer_count, 0)
            self.assertEqual(summary.byte_peak.payload_bytes, 0)
        one = measure_bursts([offer(11, payload=17)], [1])[0]
        self.assertEqual(one.count_peak.start_ns, 11)
        self.assertEqual(one.byte_peak.payload_bytes, 17)

    def test_random_small_schedules_match_brute_force(self):
        rng = random.Random(4107)
        for case in range(100):
            deadlines = sorted(rng.randrange(0, 14) for _ in range(rng.randrange(0, 13)))
            rows = [
                offer(deadline, rng.randrange(3), rng.randrange(4), rng.randrange(0, 24), index)
                for index, deadline in enumerate(deadlines)
            ]
            for duration in (1, 2, 5, 9):
                with self.subTest(case=case, duration=duration):
                    actual = measure_bursts(rows, [duration])[0]
                    expected_count, expected_bytes = brute_force(rows, duration)
                    self.assertEqual(
                        (actual.count_peak.start_ns, actual.count_peak.offer_count,
                         actual.count_peak.payload_bytes, actual.count_peak.boards),
                        expected_count,
                    )
                    self.assertEqual(
                        (actual.byte_peak.start_ns, actual.byte_peak.offer_count,
                         actual.byte_peak.payload_bytes, actual.byte_peak.boards),
                        expected_bytes,
                    )

    def test_registered_schedule_can_be_streamed(self):
        from scripts.verification.t12_offered_schedule import offered_schedule

        result = measure_bursts(offered_schedule("small"), [1_000_000_000])[0]
        self.assertGreater(result.count_peak.offer_count, 0)
        self.assertGreater(result.count_peak.payload_bytes, 0)

    def test_decreasing_deadlines_and_invalid_duration_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "deadlines must be nondecreasing"):
            measure_bursts([offer(2), offer(1, sequence=1)], [1])
        for bad in (0, -1, True, 1.0):
            with self.subTest(duration=bad), self.assertRaisesRegex(ValueError, "positive integer"):
                measure_bursts([], [bad])

    def test_invalid_offer_fields_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "payload_bytes"):
            measure_bursts([offer(0, payload=-1)], [2])
        with self.assertRaisesRegex(ValueError, "Offer"):
            measure_bursts([object()], [2])


if __name__ == "__main__":
    unittest.main()
