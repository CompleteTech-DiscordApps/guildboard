import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_window_finalization import finalize_t11_window_v1


MINUTE = 60_000
DAY = 24 * 60 * MINUTE


def journey(identity, first_attempt, remaining=100, elapsed=100):
    return {
        "id": identity,
        "first_attempt_utc_ms": first_attempt,
        "remaining_deadline_ms": remaining,
        "elapsed_since_boundary_ms": elapsed,
    }


class T11WindowFinalizationTests(unittest.TestCase):
    def test_simultaneous_cutoffs_use_half_open_windows(self):
        cutoff = DAY
        rows = [journey("before", cutoff - 1), journey("at", cutoff)]
        first = finalize_t11_window_v1(0, cutoff, rows)
        second = finalize_t11_window_v1(cutoff, cutoff + MINUTE, rows)
        self.assertEqual(first["journey_count"], 1)
        self.assertEqual(second["journey_count"], 1)
        self.assertTrue(first["all_relevant_deadlines_elapsed"])
        self.assertTrue(second["all_relevant_deadlines_elapsed"])

    def test_edit_submitted_just_before_midnight_stays_in_prior_window(self):
        midnight = DAY
        row = journey("edit", midnight - 1, remaining=25, elapsed=25)
        prior = finalize_t11_window_v1(midnight - MINUTE, midnight, [row])
        next_window = finalize_t11_window_v1(midnight, midnight + MINUTE, [row])
        self.assertEqual(prior["journey_count"], 1)
        self.assertEqual(next_window["journey_count"], 0)

    def test_open_journey_spanning_windows_is_counted_only_in_first_window(self):
        midnight = DAY
        row = journey("open", midnight - 1, remaining=500, elapsed=40)
        prior = finalize_t11_window_v1(midnight - MINUTE, midnight, [row])
        following = finalize_t11_window_v1(midnight, midnight + MINUTE, [row])
        self.assertEqual(prior["outstanding_count"], 1)
        self.assertFalse(prior["all_relevant_deadlines_elapsed"])
        self.assertEqual(following["journey_count"], 0)

    def test_wall_clock_and_unrelated_monotonic_domains_are_not_compared(self):
        # The UTC values may jump backwards; assignment is still based solely on
        # first-attempt UTC while per-journey durations are compared locally.
        rows = [journey("a", 2 * DAY, remaining=40, elapsed=50),
                journey("b", 2 * DAY + 1, remaining=900, elapsed=899)]
        result = finalize_t11_window_v1(2 * DAY, 2 * DAY + MINUTE, rows)
        self.assertEqual(result["outstanding_count"], 1)
        self.assertFalse(result["all_relevant_deadlines_elapsed"])

    def test_missing_clock_evidence_stays_unresolved_and_outstanding(self):
        result = finalize_t11_window_v1(
            0, MINUTE, [journey("missing", 1, remaining=None, elapsed=100)])
        self.assertEqual(result["unresolved_count"], 1)
        self.assertEqual(result["outstanding_count"], 1)
        self.assertFalse(result["all_relevant_deadlines_elapsed"])

    def test_late_elapsed_observation_completes_deadline_without_reassigning(self):
        cutoff = DAY
        row = journey("late", cutoff - 1, remaining=10, elapsed=11)
        result = finalize_t11_window_v1(cutoff - MINUTE, cutoff, [row])
        self.assertEqual(result["journey_count"], 1)
        self.assertEqual(result["outstanding_count"], 0)
        self.assertTrue(result["all_relevant_deadlines_elapsed"])

    def test_invalid_input_is_rejected(self):
        for start, end, rows in (
                (0, 0, []), (True, MINUTE, []),
                (0, MINUTE, [journey("bad", 1, remaining=-1)]),
                (0, MINUTE, [journey("dup", 1), journey("dup", 2)])):
            with self.subTest(start=start, end=end):
                with self.assertRaises(ValueError):
                    finalize_t11_window_v1(start, end, rows)


if __name__ == "__main__":
    unittest.main()
