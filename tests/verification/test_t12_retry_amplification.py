"""Focused checks for synthetic retry amplification reconciliation."""

import unittest
from dataclasses import replace

from scripts.verification.t12_duplicate_injection import Delivery, inject_duplicates
from scripts.verification.t12_offered_schedule import Offer, offered_schedule
from scripts.verification.t12_retry_amplification import measure_amplification


def offer(sequence, payload_bytes=1024):
    return Offer(10 * sequence, 0, 0, 0, sequence, "modify", payload_bytes)


class RetryAmplificationTests(unittest.TestCase):
    def test_standard_injection_spacing_counts_extra_attempts_and_bytes(self):
        offers = list(offered_schedule("small"))
        result = measure_amplification(offers, inject_duplicates(offers))
        duplicate_count = len(offers) // 20
        self.assertEqual(result.logical_commands, len(offers))
        self.assertEqual(result.never_submitted, 0)
        self.assertEqual(result.total_submissions, len(offers) + duplicate_count)
        self.assertEqual(result.extra_submissions, duplicate_count)
        self.assertEqual(result.offered_payload_bytes, sum(item.payload_bytes for item in offers))
        self.assertEqual(result.submitted_payload_bytes,
                         result.offered_payload_bytes + result.extra_payload_bytes)
        self.assertEqual(result.extra_payload_bytes,
                         sum(offers[index].payload_bytes for index in range(19, len(offers), 20)))

    def test_bursts_and_dropped_originals_do_not_cancel_each_other(self):
        offers = [offer(0, 80), offer(1, 140), offer(2, 220)]
        deliveries = [
            Delivery(offers[0], 2),  # retry observed although its original was dropped
            Delivery(offers[1], 1),
            Delivery(offers[1], 2),
            Delivery(offers[1], 3),  # a burst is three total submissions
        ]
        result = measure_amplification(offers, deliveries, reorder_bound=2)
        self.assertEqual(result.logical_commands, 3)
        self.assertEqual(result.never_submitted, 2)
        self.assertEqual(result.never_submitted_payload_bytes, 300)
        self.assertEqual(result.total_submissions, 4)
        self.assertEqual(result.extra_submissions, 3)
        self.assertEqual(result.extra_payload_bytes, 360)
        self.assertEqual(result.submitted_payload_bytes, 500)

    def test_changed_payload_size_or_other_command_field_is_rejected(self):
        registered = offer(4, 512)
        changed = replace(registered, payload_bytes=513)
        with self.assertRaisesRegex(ValueError, "changed registered command fields"):
            measure_amplification([registered], [Delivery(changed, 1)])
        with self.assertRaisesRegex(ValueError, "changed registered command fields"):
            measure_amplification([registered], [Delivery(replace(registered, operation="delete"), 2)])

    def test_reordered_attempts_within_bound_are_accepted(self):
        offers = [offer(0, 10), offer(1, 20), offer(2, 30)]
        result = measure_amplification(
            offers,
            [Delivery(offers[2], 1), Delivery(offers[0], 1), Delivery(offers[1], 1)],
            reorder_bound=2,
        )
        self.assertEqual(result.never_submitted, 0)
        self.assertEqual(result.total_submissions, 3)

    def test_attempt_beyond_reorder_bound_and_duplicate_attempt_identity_fail(self):
        offers = [offer(0), offer(1), offer(2)]
        with self.assertRaisesRegex(ValueError, "reorder bound"):
            measure_amplification(
                offers,
                [Delivery(offers[2], 1), Delivery(offers[0], 1)],
                reorder_bound=1,
            )
        with self.assertRaisesRegex(ValueError, "repeated attempt identity"):
            measure_amplification(offers, [Delivery(offers[0], 2), Delivery(offers[0], 2)])

    def test_empty_streams_and_empty_delivery_stream(self):
        self.assertEqual(
            measure_amplification([], []),
            measure_amplification([], []).__class__(0, 0, 0, 0, 0, 0, 0, 0),
        )
        result = measure_amplification([offer(0, 17), offer(1, 29)], [])
        self.assertEqual(result.never_submitted, 2)
        self.assertEqual(result.never_submitted_payload_bytes, 46)
        self.assertEqual(result.extra_submissions, 0)
        self.assertEqual(result.extra_payload_bytes, 0)

    def test_duplicate_offer_identity_is_ambiguous(self):
        with self.assertRaisesRegex(ValueError, "duplicate offer identity"):
            measure_amplification([offer(1), offer(1, 2048)], [])

    def test_invalid_reorder_bound_is_rejected(self):
        for value in (-1, True, 1.5):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "reorder_bound"):
                measure_amplification([], [], reorder_bound=value)


if __name__ == "__main__":
    unittest.main()
