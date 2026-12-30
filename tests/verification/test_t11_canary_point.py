from datetime import datetime, timedelta, timezone
import unittest

from scripts.verification.t11_canary_point import Canary, calculate
from scripts.verification.t11_restore_observations import Inventory, Row


UTC = timezone.utc
FAULT = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
SCOPE = ("guild", "board", "lineage")


def canary(position, operation=None, *, actor="actor", committed=None,
           restored=None, verified=True, scope=SCOPE):
    return Canary(
        Row(*scope, actor, operation or f"op{position}", position),
        committed if committed is not None else FAULT - timedelta(seconds=position),
        restored if restored is not None else FAULT + timedelta(minutes=1),
        verified,
    )


def recovered(*rows, through=0):
    return Inventory("guild", "board", through, tuple(rows))


class CanaryPointTest(unittest.TestCase):
    def test_uses_latest_verified_restored_pre_fault_canary_at_or_before_cut(self):
        old = canary(4, committed=FAULT - timedelta(minutes=8))
        latest = canary(7, committed=FAULT - timedelta(minutes=3))
        unverified = canary(8, committed=FAULT - timedelta(seconds=30), verified=False)
        post_cut = canary(11, committed=FAULT - timedelta(seconds=10))
        result = calculate(SCOPE, 10, FAULT, (old, latest, unverified, post_cut),
                           recovered(old.row, latest.row, unverified.row, post_cut.row))
        self.assertEqual(result.selected, latest)
        self.assertEqual(result.age, timedelta(minutes=3))
        self.assertIsNone(result.unknown_reason)

    def test_duplicate_sightings_of_same_canary_do_not_create_conflict(self):
        seen = canary(7, committed=FAULT - timedelta(minutes=3))
        result = calculate(SCOPE, 10, FAULT, (seen, seen), recovered(seen.row))
        self.assertEqual(result.selected, seen)
        self.assertEqual(result.age, timedelta(minutes=3))

    def test_conflicting_original_times_are_checked_before_candidate_filters(self):
        seen = canary(7, committed=FAULT - timedelta(minutes=3))
        contradictory_late_sighting = canary(
            7, committed=FAULT - timedelta(minutes=2), verified=True,
            restored=FAULT - timedelta(seconds=1))
        result = calculate(SCOPE, 10, FAULT, (seen, contradictory_late_sighting),
                           recovered(seen.row))
        self.assertIsNone(result.selected)
        self.assertIsNone(result.age)
        self.assertEqual(result.unknown_reason, "conflicting_original_commit_time")

    def test_full_identity_requires_the_same_actor_at_same_position(self):
        seen = canary(7)
        wrong_actor = Row(*SCOPE, "other-actor", seen.row.operation, seen.row.position)
        result = calculate(SCOPE, 10, FAULT, (seen,), recovered(wrong_actor))
        self.assertIsNone(result.selected)
        self.assertEqual(result.unknown_reason, "no_corroborated_canary")

    def test_restore_before_fault_is_not_eligible(self):
        seen = canary(7, restored=FAULT - timedelta(microseconds=1))
        result = calculate(SCOPE, 10, FAULT, (seen,), recovered(seen.row))
        self.assertIsNone(result.selected)
        self.assertEqual(result.unknown_reason, "no_corroborated_canary")

    def test_post_cut_canary_is_not_selected(self):
        seen = canary(11, committed=FAULT - timedelta(seconds=1))
        result = calculate(SCOPE, 10, FAULT, (seen,), recovered(seen.row))
        self.assertIsNone(result.selected)
        self.assertEqual(result.unknown_reason, "no_corroborated_canary")

    def test_positive_recovered_evidence_above_incomplete_watermark_counts(self):
        seen = canary(7)
        result = calculate(SCOPE, 10, FAULT, (seen,), recovered(seen.row, through=2))
        self.assertEqual(result.selected, seen)
        self.assertEqual(result.age, timedelta(seconds=7))

    def test_missing_or_inconsistent_trusted_time_is_explicitly_unknown(self):
        missing = Canary(canary(7).row, None, FAULT + timedelta(minutes=1), True)
        result = calculate(SCOPE, 10, FAULT, (missing,), recovered(missing.row))
        self.assertIsNone(result.age)
        self.assertEqual(result.unknown_reason, "missing_trusted_timing")

        future = canary(7, committed=FAULT + timedelta(seconds=1))
        result = calculate(SCOPE, 10, FAULT, (future,), recovered(future.row))
        self.assertIsNone(result.age)
        self.assertEqual(result.unknown_reason, "inconsistent_trusted_timing")

    def test_invalid_trial_inputs_are_rejected(self):
        seen = canary(7)
        for scope, cut, fault, sightings, inventory in (
            (("", "board", "lineage"), 10, FAULT, (seen,), recovered(seen.row)),
            (SCOPE, -1, FAULT, (seen,), recovered(seen.row)),
            (SCOPE, 10, FAULT.replace(tzinfo=None), (seen,), recovered(seen.row)),
        ):
            with self.subTest(scope=scope, cut=cut, fault=fault), self.assertRaises(ValueError):
                calculate(scope, cut, fault, sightings, inventory)


if __name__ == "__main__":
    unittest.main()
