"""Focused phase accounting tests for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_phase_spill import summarize_phase_spill
from scripts.verification.t12_load_statistics import Observation


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def report(rows, *, cutoff=12):
    return summarize_phase_spill(rows, run_started_at=at(0), warmup_ended_at=at(3),
                                 steady_ended_at=at(8), observation_cutoff_at=at(cutoff))


class LoadPhaseSpillTests(unittest.TestCase):
    def test_work_spills_across_both_phase_boundaries_and_reconciles(self):
        result = report([
            Observation(at(1), at(4), at(9), "success"),  # warmup offer, steady start, drain completion
            Observation(at(4), at(9), at(10), "timeout"), # steady offer, drain start and completion
            Observation(at(5), at(6)),                    # outstanding at cutoff
            Observation(at(7)),                            # waiting at cutoff
        ])
        self.assertEqual(result["phases"], {
            "warmup": {"offers": 1, "starts": 0, "completions": 0},
            "steady": {"offers": 3, "starts": 2, "completions": 0},
            "drain": {"offers": 0, "starts": 1, "completions": 2},
        })
        self.assertEqual(result["waiting_to_start_at_cutoff"], 1)
        self.assertEqual(result["started_without_completion_at_cutoff"], 1)
        self.assertEqual(result["terminal_failures"], {"timeout": 1})
        self.assertEqual(result["measured_totals"], result["t12_load_statistics_totals"])
        self.assertEqual(result["measured_totals"], {"offered": 3, "started": 2, "completed": 1})

    def test_events_at_boundaries_belong_to_phase_that_begins_there(self):
        result = report([
            Observation(at(3), at(3), at(3)),
            Observation(at(8), at(8), at(8)),
        ])
        self.assertEqual(result["phases"]["warmup"], {"offers": 0, "starts": 0, "completions": 0})
        self.assertEqual(result["phases"]["steady"], {"offers": 1, "starts": 1, "completions": 1})
        self.assertEqual(result["phases"]["drain"], {"offers": 1, "starts": 1, "completions": 1})
        self.assertEqual(result["waiting_to_start_at_cutoff"], 0)
        self.assertEqual(result["started_without_completion_at_cutoff"], 0)

    def test_zero_duration_attempt_counts_start_and_completion_without_outstanding(self):
        result = report([Observation(at(4), at(4), at(4))])
        self.assertEqual(result["phases"]["steady"], {"offers": 1, "starts": 1, "completions": 1})
        self.assertEqual(result["started_without_completion_at_cutoff"], 0)

    def test_missing_start_and_terminal_failure_are_separate(self):
        result = report([
            Observation(at(4), outcome="loss"),
            Observation(at(5), at(6), at(7), "rejection"),
        ])
        self.assertEqual(result["waiting_to_start_at_cutoff"], 1)
        self.assertEqual(result["started_without_completion_at_cutoff"], 0)
        self.assertEqual(result["terminal_failures"], {"rejection": 1})

    def test_rejects_impossible_order_and_naive_boundary(self):
        with self.assertRaisesRegex(ValueError, "completed without starting"):
            report([Observation(at(4), completed_at=at(5))])
        with self.assertRaisesRegex(ValueError, "started_at is out of order"):
            report([Observation(at(4), at(3))])
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            summarize_phase_spill([], run_started_at=datetime(2026, 12, 30),
                                  warmup_ended_at=at(3), steady_ended_at=at(8),
                                  observation_cutoff_at=at(12))

    def test_rejects_boundary_order_and_offers_after_cutoff(self):
        with self.assertRaisesRegex(ValueError, "phase boundaries"):
            summarize_phase_spill([], run_started_at=at(0), warmup_ended_at=at(8),
                                  steady_ended_at=at(3), observation_cutoff_at=at(12))
        with self.assertRaisesRegex(ValueError, "outside the run"):
            report([Observation(at(13))])


if __name__ == "__main__":
    unittest.main()
