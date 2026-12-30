"""Synthetic checks for UTC attribution and T11 journey clock provenance."""

from pathlib import Path
import unittest


def elapsed(start, end):
    """Return elapsed seconds only for paired readings from one clock."""
    if not isinstance(start, dict) or not isinstance(end, dict):
        return None
    clock = start.get("clock_id")
    if not clock or clock != end.get("clock_id"):
        return None
    first, last = start.get("ticks"), end.get("ticks")
    if (not isinstance(first, int) or isinstance(first, bool)
            or not isinstance(last, int) or isinstance(last, bool)
            or last < first):
        return None
    return (last - first) / 1000


def recovery_clears(*, active, matching_scope, fresh, complete, sufficient,
                    recovered):
    """Incomplete or out-of-scope evidence never clears an active incident."""
    return bool(active and matching_scope and fresh and complete and sufficient
                and recovered)


class ClockDisagreementTests(unittest.TestCase):
    def test_probe_failure_and_recovery_both_require_authorized_write(self):
        runbook = (Path(__file__).resolve().parents[2]
                   / "docs/runbooks/clock-disagreement.md").read_text()
        probe_rows = [line for line in runbook.splitlines()
                      if "12:00:07" in line or "12:10:00" in line]
        self.assertEqual(len(probe_rows), 2)
        self.assertTrue(all("authorized open/write/read" in line
                            for line in probe_rows))

    def test_utc_window_attribution_is_independent_of_elapsed_clock(self):
        observation = {"utc": "2026-12-30T12:00:04Z", "clock_id": "M-A",
                       "ticks": 812100}
        self.assertEqual(observation["utc"][:16], "2026-12-30T12:00")
        self.assertEqual(elapsed({"clock_id": "M-A", "ticks": 810000},
                                 observation), 2.1)

    def test_wall_clock_reversal_does_not_make_elapsed_duration_negative(self):
        apparent_wall_seconds = -1
        self.assertLess(apparent_wall_seconds, 0)
        self.assertEqual(elapsed({"clock_id": "M-A", "ticks": 810000},
                                 {"clock_id": "M-A", "ticks": 812100}), 2.1)

    def test_unrelated_process_clocks_are_never_subtracted(self):
        process_a = {"clock_id": "M-A", "ticks": 812100}
        process_b = {"clock_id": "M-B", "ticks": 1000}
        self.assertIsNone(elapsed(process_a, process_b))

    def test_missing_clock_provenance_is_unknown(self):
        before = {"ticks": 812100}
        after = {"clock_id": "M-B", "ticks": 1000}
        self.assertIsNone(elapsed(before, after))
        self.assertIsNone(elapsed(None, after))

    def test_invalid_or_reversed_monotonic_pair_is_unknown(self):
        for start, end in (
            ({"clock_id": "M-A", "ticks": 3}, {"clock_id": "M-A", "ticks": 2}),
            ({"clock_id": "M-A", "ticks": True}, {"clock_id": "M-A", "ticks": 2}),
        ):
            with self.subTest(start=start, end=end):
                self.assertIsNone(elapsed(start, end))

    def test_incomplete_coverage_cannot_clear_incident(self):
        for complete in (False, None):
            with self.subTest(complete=complete):
                self.assertFalse(recovery_clears(
                    active=True, matching_scope=True, fresh=True,
                    complete=complete, sufficient=True, recovered=True))

    def test_complete_recovery_requires_all_existing_evidence_conditions(self):
        accepted = dict(active=True, matching_scope=True, fresh=True,
                        complete=True, sufficient=True, recovered=True)
        self.assertTrue(recovery_clears(**accepted))
        for key in ("matching_scope", "fresh", "sufficient", "recovered"):
            with self.subTest(key=key):
                incomplete = dict(accepted, **{key: False})
                self.assertFalse(recovery_clears(**incomplete))

    def test_independent_failure_does_not_turn_missing_journey_into_recovery(self):
        probe_failed = True
        journey_coverage_complete = False
        self.assertTrue(probe_failed)
        self.assertFalse(recovery_clears(
            active=True, matching_scope=True, fresh=True,
            complete=journey_coverage_complete, sufficient=False, recovered=False))


if __name__ == "__main__":
    unittest.main()
