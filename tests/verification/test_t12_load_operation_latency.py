"""Focused synthetic operation latency tests for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_operation_latency import summarize_operation_latency
from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_offered_schedule import Offer


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def offer(sequence, operation):
    return Offer(0, 0, 0, 0, sequence, operation, 32)


def summarize(rows):
    return summarize_operation_latency(
        rows, run_started_at=at(0), warmup_ended_at=at(0), run_ended_at=at(20)
    )


class OperationLatencyTests(unittest.TestCase):
    def test_rare_slow_compound_stays_visible_and_pooled_uses_samples(self):
        rows = [
            (offer(i, "modify"), Observation(at(i), at(i + .1), at(i + .2), "success", {"ack": 2}))
            for i in range(1, 20)
        ]
        rows.append((offer(20, "compound"), Observation(at(20), at(20), at(20), "success", {"ack": 500})))
        result = summarize(rows)

        self.assertEqual(result["classes"]["compound"]["metrics"]["ack"]["p95_ms"], 500.0)
        self.assertEqual(result["classes"]["compound"]["offered"], 1)
        self.assertEqual(result["pooled"]["metrics"]["ack"]["p95_ms"], 2.0)
        self.assertEqual(result["pooled"]["metrics"]["ack"]["p99_ms"], 500.0)

    def test_empty_class_and_timeout_without_completion_sample_are_visible(self):
        result = summarize([
            (offer(1, "modify"), Observation(at(1), at(2), None, "timeout", {"ack": None}))
        ])

        self.assertEqual(result["classes"]["compound"]["offered"], 0)
        self.assertEqual(result["classes"]["compound"]["metrics"]["ack"], {
            "sample_count": 0, "missing_count": 0, "p95_ms": None, "p99_ms": None
        })
        self.assertEqual(result["classes"]["modify"]["terminal"], 0)
        self.assertEqual(result["classes"]["modify"]["successful"], 0)
        self.assertEqual(result["classes"]["modify"]["metrics"]["ack"]["missing_count"], 1)

    def test_unknown_category_is_kept_in_explicit_bucket(self):
        result = summarize([
            (offer(1, "future-op"), Observation(at(1), metrics_ms={"ack": 9}))
        ])
        self.assertEqual(result["classes"]["unknown"]["offered"], 1)
        self.assertEqual(result["classes"]["unknown"]["metrics"]["ack"]["p95_ms"], 9.0)

    def test_exact_nearest_rank_boundary_and_input_order_independence(self):
        rows = [
            (offer(i, "create"), Observation(at(i), metrics_ms={"ack": value}))
            for i, value in enumerate(range(1, 21), start=1)
        ]
        first = summarize(rows)
        second = summarize(list(reversed(rows)))
        self.assertEqual(first["classes"]["create"]["metrics"]["ack"]["p95_ms"], 19.0)
        self.assertEqual(first, second)

    def test_duplicate_offers_and_oversized_input_are_rejected(self):
        item = (offer(1, "delete"), Observation(at(1)))
        with self.assertRaisesRegex(ValueError, "duplicates an offer"):
            summarize([item, item])
        with self.assertRaisesRegex(ValueError, "bounded"):
            summarize_operation_latency(
                [item] * 1_000_001,
                run_started_at=at(0), warmup_ended_at=at(0), run_ended_at=at(20),
            )


if __name__ == "__main__":
    unittest.main()
