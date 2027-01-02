import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification.t11_queue_gauge_balance import reconcile


def generation(queue, generation_id, opening, capacity, first_sequence=0):
    return {
        "queue": queue,
        "generation": generation_id,
        "opening_depth": opening,
        "capacity": capacity,
        "first_sequence": first_sequence,
    }


def event(queue, generation_id, timestamp, sequence, kind):
    return {
        "queue": queue,
        "generation": generation_id,
        "timestamp": timestamp,
        "sequence": sequence,
        "kind": kind,
    }


def sample(queue, generation_id, timestamp, through, depth):
    return {
        "queue": queue,
        "generation": generation_id,
        "timestamp": timestamp,
        "through": through,
        "depth": depth,
    }


class QueueGaugeBalanceTests(unittest.TestCase):
    def test_balances_admissions_completions_cancellations_and_rejections(self):
        spec = [generation("q", "g1", 1, 2)]
        events = [
            event("q", "g1", 10, 0, "admit"),
            event("q", "g1", 11, 1, "complete"),
            event("q", "g1", 12, 2, "cancel"),
            event("q", "g1", 13, 3, "reject"),
        ]
        result = reconcile(spec, events, [sample("q", "g1", 14, 3, 0)])[0]
        self.assertEqual(result["status"], "balanced")
        self.assertEqual(result["counts"], {
            "admissions": 1, "completions": 1, "cancellations": 1, "rejections": 1,
        })
        self.assertEqual(result["final_depth"], 0)

    def test_equal_timestamps_follow_explicit_sequence_and_find_transient_overflow(self):
        spec = [generation("q", "g1", 1, 1)]
        events = [event("q", "g1", 5, 0, "admit"),
                  event("q", "g1", 5, 1, "complete")]
        result = reconcile(spec, events, [sample("q", "g1", 5, 1, 1)])[0]
        self.assertTrue(result["transient_overflow"])
        self.assertEqual(result["final_depth"], 1)

    def test_rejected_arrival_at_capacity_does_not_raise_depth(self):
        result = reconcile(
            [generation("q", "g", 2, 2)],
            [event("q", "g", 1, 0, "reject")],
            [sample("q", "g", 1, 0, 2)],
        )[0]
        self.assertEqual(result["final_depth"], 2)
        self.assertFalse(result["transient_overflow"])
        self.assertEqual(result["counts"]["rejections"], 1)

    def test_missing_event_sequence_is_reported_and_sample_is_not_compared(self):
        result = reconcile(
            [generation("q", "g", 0, 4)],
            [event("q", "g", 1, 0, "admit"), event("q", "g", 3, 2, "complete")],
            [sample("q", "g", 3, 2, 0)],
        )[0]
        self.assertEqual(result["status"], "incomplete")
        self.assertTrue(result["missing_events"])
        self.assertIsNone(result["sample_matches"])

    def test_negative_depth_and_overcapacity_are_distinct(self):
        rows = reconcile(
            [generation("negative", "g", 0, 1), generation("full", "g", 1, 1)],
            [event("negative", "g", 1, 0, "complete"),
             event("full", "g", 1, 0, "admit")],
            [sample("negative", "g", 1, 0, 0), sample("full", "g", 1, 0, 1)],
        )
        by_queue = {row["queue"]: row for row in rows}
        self.assertTrue(by_queue["negative"]["negative_depth"])
        self.assertTrue(by_queue["full"]["transient_overflow"])

    def test_initial_overcapacity_and_sample_timestamp_cut_are_checked(self):
        row = reconcile([generation("q", "g", 2, 1)], [], [sample("q", "g", 0, -1, 2)])[0]
        self.assertTrue(row["transient_overflow"])
        with self.assertRaisesRegex(ValueError, "precedes its event cut"):
            reconcile(
                [generation("q", "g", 0, 2)],
                [event("q", "g", 2, 0, "admit")],
                [sample("q", "g", 1, 0, 1)],
            )

    def test_sampled_depth_disagreement_is_explicit(self):
        result = reconcile(
            [generation("q", "g", 0, 5)], [event("q", "g", 1, 0, "admit")],
            [sample("q", "g", 1, 0, 0)],
        )[0]
        self.assertEqual(result["status"], "mismatch")
        self.assertFalse(result["sample_matches"])

    def test_local_sequences_are_scoped_by_queue_and_restart_carries_open_work(self):
        specs = [generation("a", "old", 2, 4), generation("a", "new", 2, 4),
                 generation("b", "only", 0, 3)]
        events = [event("b", "only", 1, 0, "admit")]
        samples = [sample("a", "old", 1, -1, 2), sample("a", "new", 2, -1, 2),
                   sample("b", "only", 1, 0, 1)]
        rows = reconcile(specs, events, samples)
        self.assertEqual([row["status"] for row in rows], ["balanced", "balanced", "balanced"])
        self.assertTrue(rows[1]["counter_reset"])
        self.assertEqual(rows[1]["final_depth"], 2)

    def test_bounded_inputs_and_invalid_values_are_rejected(self):
        with self.assertRaises(ValueError):
            reconcile([generation("q", "g", 0, 1)], [], [sample("q", "g", 0, -1, -1)])
        with self.assertRaises(ValueError):
            reconcile([generation("q", "g", 0, 1)],
                      [event("q", "g", 0, 0, "admit")] * 100_001, [])


if __name__ == "__main__":
    unittest.main()
