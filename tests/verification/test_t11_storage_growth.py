import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_storage_growth import plan_storage


def reading(day, *, used, usable=100, sql=20, logs=10, snapshots=5,
            private_assets=15, backup_workspace=0):
    return {
        "timestamp": f"2026-12-{day:02d}T00:00:00Z",
        "used_bytes": used,
        "usable_bytes": usable,
        "components": {
            "sql": sql,
            "logs": logs,
            "snapshots": snapshots,
            "private_assets": private_assets,
            "backup_workspace": backup_workspace,
        },
    }


class StorageGrowthTests(unittest.TestCase):
    def test_flat_usage_has_zero_growth_and_exact_headroom_boundary(self):
        result = plan_storage([reading(1, used=50), reading(2, used=50)], 10)
        self.assertEqual(result["persistent_used_delta_bytes"], 0)
        self.assertEqual(result["unattributed_persistent_delta_bytes"], 0)
        self.assertEqual(result["estimate"]["whole_days_to_headroom_at_assumption"], 5)

    def test_declining_components_report_negative_growth(self):
        result = plan_storage([
            reading(1, used=50, sql=25), reading(2, used=40, sql=15)
        ], 10)
        self.assertEqual(result["components"]["sql"]["delta_bytes"], -10)
        self.assertEqual(result["components"]["sql"]["growth_rate"], {
            "numerator": -10 * 86_400 * 1_000_000,
            "denominator": 86_400 * 1_000_000,
            "unit": "bytes/day"
        })
        self.assertEqual(result["latest"]["headroom_bytes"], 60)

    def test_simultaneous_backup_and_snapshot_creation_keeps_backup_separate(self):
        result = plan_storage([
            reading(1, used=50),
            reading(2, used=60, snapshots=15, backup_workspace=80),
        ], 10)
        self.assertEqual(result["components"]["snapshots"]["delta_bytes"], 10)
        self.assertEqual(result["components"]["backup_workspace"]["delta_bytes"], 80)
        self.assertEqual(result["unattributed_persistent_delta_bytes"], 0)
        self.assertFalse(result["backup_workspace_included_in_persistent_reconciliation"])

    def test_capacity_change_is_reported_without_counting_as_used_growth(self):
        result = plan_storage([
            reading(1, used=50, usable=80), reading(2, used=55, usable=120)
        ], 10)
        self.assertEqual(result["intervals"][0]["usable_capacity_delta_bytes"], 40)
        self.assertEqual(result["persistent_used_delta_bytes"], 5)
        self.assertEqual(result["latest"]["headroom_bytes"], 65)

    def test_total_usage_reconciliation_reports_unattributed_level_and_movement(self):
        result = plan_storage([
            reading(1, used=55), reading(2, used=58, sql=23, logs=10)
        ], 10)
        self.assertEqual(result["unattributed_persistent_used_bytes"], {"start": 5, "end": 5})
        self.assertEqual(result["unattributed_persistent_delta_bytes"], 0)

    def test_missing_component_sample_marks_growth_and_reconciliation_unknown(self):
        middle = reading(2, used=55)
        middle["components"]["logs"] = None
        result = plan_storage([reading(1, used=50), middle, reading(3, used=60)], 10)
        self.assertIsNone(result["components"]["logs"]["delta_bytes"])
        self.assertEqual(result["components"]["logs"]["missing_samples"], 1)
        self.assertIsNone(result["intervals"][0]["unattributed_delta_bytes"])
        self.assertIsNone(result["unattributed_persistent_delta_bytes"])

    def test_nonmonotonic_timestamps_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "strictly increasing"):
            plan_storage([reading(2, used=50), reading(1, used=51)], 1)

    def test_already_exceeded_capacity_has_negative_headroom_and_zero_days(self):
        result = plan_storage([reading(1, used=101), reading(2, used=105)], 1)
        self.assertTrue(result["latest"]["capacity_exceeded"])
        self.assertEqual(result["latest"]["headroom_bytes"], -5)
        self.assertEqual(result["estimate"]["whole_days_to_headroom_at_assumption"], 0)

    def test_candidate_threshold_uses_exact_integer_boundary_and_is_labelled(self):
        at = plan_storage([reading(1, used=70), reading(2, used=70)], 0)
        below = plan_storage([reading(1, used=69), reading(2, used=69)], 0)
        self.assertTrue(at["t11_disk_investigation_level"]["at_or_above_candidate"])
        self.assertFalse(below["t11_disk_investigation_level"]["at_or_above_candidate"])
        self.assertEqual(at["t11_disk_investigation_level"]["evidence_label"], "candidate only")
        self.assertIsNone(at["estimate"]["whole_days_to_headroom_at_assumption"])

    def test_exact_capacity_boundary_is_not_exceeded(self):
        result = plan_storage([reading(1, used=99), reading(2, used=100)], 3)
        self.assertFalse(result["latest"]["capacity_exceeded"])
        self.assertEqual(result["latest"]["headroom_bytes"], 0)
        self.assertEqual(result["estimate"]["whole_days_to_headroom_at_assumption"], 0)

    def test_invalid_counts_missing_total_and_zero_capacity_are_handled(self):
        for bad in (True, -1, 1.5):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                plan_storage([reading(1, used=10), reading(2, used=10)], bad)
        rows = [reading(1, used=0, usable=0), reading(2, used=1, usable=0)]
        self.assertIsNone(plan_storage(rows, 1)["t11_disk_investigation_level"]["at_or_above_candidate"])
        rows[0]["used_bytes"] = None
        with self.assertRaisesRegex(ValueError, "used_bytes"):
            plan_storage(rows, 1)


if __name__ == "__main__":
    unittest.main()
