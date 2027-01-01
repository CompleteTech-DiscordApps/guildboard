"""Focused reconciliation tests for synthetic T12 offer observations."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_offer_coverage import (
    MAX_ROWS,
    MAX_SAMPLE,
    summarize_offer_coverage,
)
from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_offered_schedule import Offer


BASE = datetime(2026, 12, 29, tzinfo=timezone.utc)


def offer(sequence, *, guild=0, board=0, editor=0, deadline=None, operation="modify", payload=32):
    return Offer(sequence if deadline is None else deadline, guild, board, editor,
                 sequence, operation, payload)


def observation(index, *, started=True):
    when = BASE + timedelta(seconds=index)
    return Observation(when, when if started else None)


def pair(item, index, *, started=True):
    return item, observation(index, started=started)


class OfferCoverageTests(unittest.TestCase):
    def test_complete_records_reconcile_and_observation_only_no_start_is_counted(self):
        schedule = [offer(i) for i in range(4)]
        attempts = [pair(item, i, started=i != 2) for i, item in enumerate(schedule)]
        result = summarize_offer_coverage(schedule, attempts)
        self.assertEqual(result["schedule_count"], 4)
        self.assertEqual(result["attempt_record_count"], 4)
        self.assertEqual(result["matched_first_attempts"], 4)
        self.assertEqual(result["missing_observations"], 0)
        self.assertEqual(result["never_started"], 1)
        self.assertEqual(result["unexpected_attempt_records"], 0)
        self.assertEqual(result["duplicate_first_attempts"], 0)

    def test_missing_observation_differs_from_observation_that_never_started(self):
        schedule = [offer(i) for i in range(3)]
        result = summarize_offer_coverage(schedule, [pair(schedule[0], 0, started=False)])
        self.assertEqual(result["missing_observations"], 2)
        self.assertEqual(result["never_started"], 1)
        self.assertEqual(result["samples"], [
            {"kind": "missing_observation", "schedule_position": 1},
            {"kind": "missing_observation", "schedule_position": 2},
        ])

    def test_full_scope_prevents_swapped_board_identity_and_repeated_editor_sequences(self):
        schedule = [offer(7, guild=1, board=2), offer(7, guild=1, board=3)]
        swapped = [pair(schedule[1], 0), pair(schedule[0], 1)]
        result = summarize_offer_coverage(schedule, swapped)
        self.assertEqual(result["matched_first_attempts"], 2)
        self.assertEqual(result["unexpected_attempt_records"], 0)
        self.assertEqual(result["reordered"], 1)

        repeated = [offer(4, editor=0), offer(4, editor=1)]
        self.assertEqual(summarize_offer_coverage(repeated, [pair(x, i) for i, x in enumerate(repeated)])[
            "matched_first_attempts"], 2)

    def test_equal_counts_still_detect_missing_middle_offset_by_duplicate(self):
        schedule = [offer(i) for i in range(3)]
        attempts = [pair(schedule[0], 0), pair(schedule[0], 1), pair(schedule[2], 2)]
        result = summarize_offer_coverage(schedule, attempts)
        self.assertEqual(result["schedule_count"], result["attempt_record_count"])
        self.assertEqual(result["missing_observations"], 1)
        self.assertEqual(result["duplicate_first_attempts"], 1)
        self.assertEqual(result["samples"][:2], [
            {"kind": "missing_observation", "schedule_position": 1},
            {"kind": "duplicate_first_attempt", "schedule_position": 0, "attempt_position": 1},
        ])

    def test_conflicting_metadata_in_duplicate_record_is_not_hidden(self):
        scheduled = offer(0, deadline=10)
        duplicate = offer(0, deadline=11)
        result = summarize_offer_coverage(
            [scheduled], [pair(scheduled, 0), pair(duplicate, 1)]
        )
        self.assertEqual(result["duplicate_first_attempts"], 1)
        self.assertEqual(result["conflicting_metadata"], 1)
        self.assertEqual(result["metadata_conflict_fields"]["deadline_ns"], 1)
        self.assertEqual(result["samples"], [
            {"kind": "duplicate_first_attempt", "schedule_position": 0, "attempt_position": 1},
            {"kind": "conflicting_metadata", "schedule_position": 0, "attempt_position": 1},
        ])

    def test_never_started_duplicate_identity_count_is_order_independent(self):
        scheduled = offer(0)
        unstarted = pair(scheduled, 0, started=False)
        started = pair(scheduled, 1, started=True)

        forward = summarize_offer_coverage([scheduled], [unstarted, started])
        reverse = summarize_offer_coverage([scheduled], [started, unstarted])
        self.assertEqual(forward["never_started"], 0)
        self.assertEqual(reverse["never_started"], 0)

        both_unstarted = summarize_offer_coverage(
            [scheduled], [unstarted, pair(scheduled, 1, started=False)]
        )
        self.assertEqual(both_unstarted["never_started"], 1)

    def test_deadline_operation_payload_conflicts_are_counted_without_values(self):
        scheduled = offer(0, deadline=10, operation="modify", payload=32)
        attempted = offer(0, deadline=11, operation="create", payload=64)
        result = summarize_offer_coverage([scheduled], [pair(attempted, 0)])
        self.assertEqual(result["conflicting_metadata"], 1)
        self.assertEqual(result["metadata_conflict_fields"], {
            "deadline_ns": 1, "operation": 1, "payload_bytes": 1,
        })
        self.assertEqual(result["samples"], [
            {"kind": "conflicting_metadata", "schedule_position": 0, "attempt_position": 0},
        ])
        self.assertNotIn("32", str(result))
        self.assertNotIn("64", str(result))

    def test_reordered_observations_are_reported_and_counts_ignore_input_order(self):
        schedule = [offer(i) for i in range(4)]
        ordered = [pair(item, i) for i, item in enumerate(schedule)]
        shuffled = [ordered[2], ordered[0], ordered[3], ordered[1]]
        first = summarize_offer_coverage(schedule, ordered)
        second = summarize_offer_coverage(schedule, shuffled)
        self.assertEqual(first["reordered"], 0)
        self.assertEqual(second["reordered"], 2)
        for field in ("schedule_count", "attempt_record_count", "matched_first_attempts",
                      "missing_observations", "unexpected_attempt_records", "never_started"):
            self.assertEqual(first[field], second[field])

    def test_truncated_schedule_reports_excess_records_as_unexpected(self):
        full = [offer(i) for i in range(4)]
        result = summarize_offer_coverage(full[:2], [pair(item, i) for i, item in enumerate(full)])
        self.assertEqual(result["missing_observations"], 0)
        self.assertEqual(result["unexpected_attempt_records"], 2)
        self.assertEqual(result["matched_first_attempts"], 2)

    def test_samples_and_input_sizes_are_bounded(self):
        schedule = [offer(0)]
        with self.assertRaisesRegex(ValueError, "sample_limit"):
            summarize_offer_coverage(schedule, [], sample_limit=MAX_SAMPLE + 1)
        with self.assertRaisesRegex(ValueError, "sample_limit"):
            summarize_offer_coverage(schedule, [], sample_limit=True)
        with self.assertRaisesRegex(ValueError, "bounded"):
            summarize_offer_coverage([offer(i) for i in range(MAX_ROWS + 1)], [])
        with self.assertRaisesRegex(ValueError, "bounded"):
            summarize_offer_coverage([], [pair(offer(i), i) for i in range(MAX_ROWS + 1)])
        anomalies = summarize_offer_coverage([], [pair(offer(i), i) for i in range(10)], sample_limit=3)
        self.assertEqual(len(anomalies["samples"]), 3)

    def test_invalid_records_and_times_are_rejected(self):
        item = offer(0)
        good = pair(item, 0)
        bad = [
            [item],
            (item, None),
            (offer(0, editor=True), observation(0)),
            (offer(0, operation=""), observation(0)),
            (item, Observation(BASE.replace(tzinfo=None))),
            (item, Observation(BASE, BASE - timedelta(seconds=1))),
        ]
        for row in bad:
            with self.subTest(row=row), self.assertRaises(ValueError):
                summarize_offer_coverage([item], [row])
        with self.assertRaisesRegex(ValueError, "duplicates a scoped offer"):
            summarize_offer_coverage([item, item], [good])


if __name__ == "__main__":
    unittest.main()
