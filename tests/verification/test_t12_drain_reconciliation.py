"""Focused synthetic drain accounting for GB-T12.04.01.T1 (#413)."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_drain_reconciliation import (
    OUTCOMES,
    ScheduledAttempt,
    TerminalObservation,
    reconcile_drain,
)


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


class DrainReconciliationTests(unittest.TestCase):
    def reconcile(self, attempts, observations, *, stop=10, deadline=20):
        return reconcile_drain(
            attempts,
            observations,
            warmup_ended_at=at(5),
            stop_at=at(stop),
            drain_deadline=at(deadline),
            measured_run_totals={"offered": 12, "started": 9, "completed": 6},
        )

    def test_hand_calculated_conservation_across_measured_and_warmup_cohorts(self):
        attempts = [
            ScheduledAttempt("warmup-carry", at(2), at(3)),
            ScheduledAttempt("success", at(6), at(7)),
            ScheduledAttempt("timeout", at(7), at(8)),
            ScheduledAttempt("lost", at(8), at(9)),
            ScheduledAttempt("never-started", at(9)),
            ScheduledAttempt("at-stop", at(9), at(9)),
        ]
        observations = [
            TerminalObservation("at-stop", at(10), "success"),
            TerminalObservation("success", at(12), "success"),
            TerminalObservation("timeout", at(13), "timeout"),
            TerminalObservation("lost", at(14), "loss"),
        ]

        result = self.reconcile(attempts, observations)

        measured = result["measured"]
        self.assertEqual(measured["outstanding_at_stop"], 4)
        self.assertEqual(measured["completed_by_deadline"], 1)
        self.assertEqual(measured["timed_out_by_deadline"], 1)
        self.assertEqual(measured["explicitly_lost_by_deadline"], 1)
        self.assertEqual(measured["unresolved_at_deadline"], 1)
        self.assertEqual(measured["not_started_at_stop"], 1)
        self.assertEqual(measured["conservation_total"], 4)
        self.assertEqual(result["warmup_carryover"]["outstanding_at_stop"], 1)
        self.assertEqual(result["warmup_carryover"]["unresolved_at_deadline"], 1)
        self.assertEqual(result["measured_run_totals"], {"offered": 12, "started": 9, "completed": 6})

    def test_completion_at_stop_is_not_outstanding_and_deadline_is_inclusive(self):
        attempts = [ScheduledAttempt("same-time", at(6), at(7)),
                    ScheduledAttempt("deadline", at(8), at(9))]
        observations = [TerminalObservation("same-time", at(10), "success"),
                        TerminalObservation("deadline", at(20), "conflict")]
        measured = self.reconcile(attempts, observations)["measured"]
        self.assertEqual(measured["outstanding_at_stop"], 1)
        self.assertEqual(measured["completed_by_deadline"], 1)
        self.assertEqual(measured["outcomes_by_deadline"]["conflict"], 1)

    def test_late_confirmation_does_not_change_deadline_unresolved_result(self):
        result = self.reconcile(
            [ScheduledAttempt("late", at(6), at(7))],
            [TerminalObservation("late", at(21), "success")],
        )["measured"]
        self.assertEqual(result["unresolved_at_deadline"], 1)
        self.assertEqual(result["completed_by_deadline"], 0)
        self.assertEqual(result["late_confirmations"], 1)
        self.assertEqual(result["late_outcomes"]["success"], 1)

    def test_duplicate_terminal_observations_are_deduplicated_by_attempt(self):
        result = self.reconcile(
            [ScheduledAttempt("retry", at(6), at(7))],
            [TerminalObservation("retry", at(12), "success"),
             TerminalObservation("retry", at(13), "success"),
             TerminalObservation("retry", at(14), "loss")],
        )["measured"]
        self.assertEqual(result["outstanding_at_stop"], 1)
        self.assertEqual(result["completed_by_deadline"], 1)
        self.assertEqual(result["explicitly_lost_by_deadline"], 0)
        self.assertEqual(result["duplicate_terminal_observations"], 2)

    def test_retry_attempts_remain_unique_scheduled_work(self):
        attempts = [ScheduledAttempt("retry-1", at(6), at(7)),
                    ScheduledAttempt("retry-2", at(8), at(9))]
        result = self.reconcile(
            attempts,
            [TerminalObservation("retry-1", at(11), "timeout"),
             TerminalObservation("retry-2", at(12), "success")],
        )["measured"]
        self.assertEqual(result["outstanding_at_stop"], 2)
        self.assertEqual(result["completed_by_deadline"], 1)
        self.assertEqual(result["timed_out_by_deadline"], 1)
        self.assertEqual(result["conservation_total"], 2)

    def test_invalid_ids_times_outcomes_and_duplicate_schedules_are_rejected(self):
        valid = ScheduledAttempt("a", at(6), at(7))
        bad_cases = [
            ([valid, valid], []),
            ([valid], [TerminalObservation("unknown", at(8), "success")]),
            ([ScheduledAttempt("a", at(6)),], [TerminalObservation("a", at(8), "success")]),
            ([valid], [TerminalObservation("a", at(6), "success")]),
            ([valid], [TerminalObservation("a", at(8), "unknown")]),
        ]
        for attempts, observations in bad_cases:
            with self.subTest(attempts=attempts, observations=observations):
                with self.assertRaises(ValueError):
                    self.reconcile(attempts, observations)

    def test_all_existing_terminal_outcomes_are_recognized(self):
        self.assertEqual(OUTCOMES, frozenset({"success", "timeout", "loss", "conflict", "rejection", "throttle"}))


if __name__ == "__main__":
    unittest.main()
