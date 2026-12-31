import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_backup_schedule_gaps import ScheduleInputError, evaluate_backup_schedule


SLOTS = [
    {"slot_id": "slot-1", "schedule_id": "nightly", "due_at": 10},
    {"slot_id": "slot-2", "schedule_id": "nightly", "due_at": 20},
    {"slot_id": "slot-3", "schedule_id": "nightly", "due_at": 30},
    {"slot_id": "slot-4", "schedule_id": "nightly", "due_at": 40},
]


def attempt(slot, generation, attempt_id, started, state="completed", completed=None, verified=None, point=None):
    return {
        "slot_id": slot, "schedule_id": "nightly", "generation": generation,
        "attempt_id": attempt_id, "started_at": started, "state": state,
        "completed_at": completed, "verified_at": verified, "recovery_point": point,
    }


class BackupScheduleGapsTests(unittest.TestCase):
    def test_missing_and_late_starts_and_consecutive_misses_follow_supplied_order(self):
        attempts = [attempt("slot-3", 1, "late", 35, completed=36, verified=37, point="cut-3")]
        early, later = evaluate_backup_schedule(SLOTS, attempts, [30, 40])
        self.assertEqual(early["missed_slots"], ["slot-1", "slot-2", "slot-3"])
        self.assertEqual(early["consecutive_missed"], 3)
        self.assertEqual(early["last_verified_recovery_point"], None)
        self.assertEqual(later["missed_slots"], ["slot-1", "slot-2", "slot-4"])
        self.assertEqual(later["consecutive_missed"], 2)
        self.assertIn("late_start", later["slots"][2]["attempts"][0]["labels"])

    def test_overlapping_attempts_retries_and_failed_retry_preserve_verified_point(self):
        attempts = [
            attempt("slot-1", 1, "first", 10, completed=15, verified=18, point="cut-a"),
            attempt("slot-1", 2, "retry", 14, state="failed"),
            attempt("slot-2", 3, "overlap", 19, state="running"),
        ]
        result = evaluate_backup_schedule(SLOTS, attempts, [16, 20])
        self.assertEqual(result[0]["last_verified_recovery_point"], None)
        self.assertEqual(result[1]["last_verified_recovery_point"]["recovery_point"], "cut-a")
        labels = [a["labels"] for a in result[1]["slots"][0]["attempts"]]
        self.assertIn("verified_completion", labels[0])
        self.assertIn("failed", labels[1])
        self.assertIn("still_running", result[1]["slots"][1]["attempts"][0]["labels"])
        self.assertEqual(result[1]["slots"][0]["retry_count"], 1)

    def test_completion_and_delayed_verification_never_leak_into_earlier_instant(self):
        attempts = [
            attempt("slot-1", 1, "done-later", 10, completed=15, verified=16, point="future-cut"),
            attempt("slot-2", 2, "verify-later", 20, completed=21, verified=25, point="late-proof"),
        ]
        before, completed, verified = evaluate_backup_schedule(SLOTS, attempts, [14, 22, 25])
        self.assertEqual(before["last_verified_recovery_point"], None)
        self.assertIn("still_running", before["slots"][0]["attempts"][0]["labels"])
        self.assertEqual(completed["last_verified_recovery_point"]["recovery_point"], "future-cut")
        self.assertIn("awaiting_verification", completed["slots"][1]["attempts"][0]["labels"])
        self.assertEqual(verified["last_verified_recovery_point"]["recovery_point"], "late-proof")

    def test_duplicate_generation_is_visible_and_not_recovery_evidence(self):
        attempts = [
            attempt("slot-1", 7, "dup-a", 10, completed=11, verified=12, point="one"),
            attempt("slot-1", 7, "dup-b", 13, completed=14, verified=15, point="two"),
        ]
        result = evaluate_backup_schedule(SLOTS, attempts, [20])[0]
        self.assertTrue(all("duplicate_generation" in a["labels"] for a in result["slots"][0]["attempts"]))
        self.assertIsNone(result["last_verified_recovery_point"])

    def test_future_duplicate_generation_does_not_change_earlier_observation(self):
        attempts = [
            attempt("slot-1", 9, "first", 10, completed=11, verified=12, point="valid-then"),
            attempt("slot-1", 9, "later", 30, completed=31, verified=32, point="ambiguous-later"),
        ]
        earlier, later = evaluate_backup_schedule(SLOTS, attempts, [20, 35])
        self.assertEqual(earlier["last_verified_recovery_point"]["recovery_point"], "valid-then")
        self.assertIsNone(later["last_verified_recovery_point"])
        self.assertIn("duplicate_generation", later["slots"][0]["attempts"][0]["labels"])

    def test_interrupted_attempt_waits_for_revalidation(self):
        result = evaluate_backup_schedule(
            SLOTS, [attempt("slot-1", 1, "interrupted", 10, state="interrupted")], [12]
        )[0]
        self.assertIn("interrupted_awaiting_revalidation", result["slots"][0]["attempts"][0]["labels"])
        self.assertIsNone(result["last_verified_recovery_point"])

    def test_attempt_identity_and_timestamp_errors_reject_input(self):
        bad = [attempt("slot-1", True, "bad", 10, completed=11, verified=12, point="x")]
        with self.assertRaises(ScheduleInputError):
            evaluate_backup_schedule(SLOTS, bad, [20])
        duplicate = [attempt("slot-1", 1, "same", 10), attempt("slot-2", 2, "same", 20)]
        with self.assertRaises(ScheduleInputError):
            evaluate_backup_schedule(SLOTS, duplicate, [20])


if __name__ == "__main__":
    unittest.main()
