"""Synthetic byte-accounting checks for T5's bounded capacity worksheet."""

import unittest

from scripts.verification.t5_capacity_inventory import (
    Measurement,
    Volume,
    evaluate_inventory,
)


REQUIRED = (
    "live_state",
    "events",
    "retained_receipts",
    "indexes",
    "assets",
    "staging",
    "backups",
    "outbox",
    "database_logs",
    "audit",
)


class CapacityInventoryTests(unittest.TestCase):
    def volume(self, name="db", capacity=1000, watermark=800, reserve=100, used=None):
        return Volume(name, capacity, watermark, reserve, used)

    def measurement(self, allocation_id, category, size, volume="db"):
        return Measurement(allocation_id, volume, (category,), size)

    def result_for(self, result, name="db"):
        return next(item for item in result.volumes if item.volume == name)

    def test_multi_volume_layout_keeps_usage_scoped_and_unaccounted_separate(self):
        result = evaluate_inventory(
            [self.volume("db", 1000, 800, 100, 400),
             self.volume("assets", 500, 400, 50, 250)],
            [
                self.measurement("state-1", "live_state", 300),
                self.measurement("receipt-1", "retained_receipts", 100),
                self.measurement("asset-1", "assets", 250, "assets"),
            ],
            ("live_state", "retained_receipts", "assets"),
        )
        db = self.result_for(result)
        assets = self.result_for(result, "assets")
        self.assertEqual(db.classified_bytes, 400)
        self.assertEqual(db.unaccounted_bytes, 0)
        self.assertEqual(db.headroom_bytes, 600)
        self.assertEqual(db.category_bytes["live_state"], 300)
        self.assertEqual(db.category_bytes["retained_receipts"], 100)
        self.assertEqual(assets.classified_bytes, 250)
        self.assertEqual(assets.unaccounted_bytes, 0)
        self.assertEqual(assets.headroom_bytes, 250)
        self.assertEqual(db.status, "within_bounds")
        self.assertEqual(assets.status, "within_bounds")
        self.assertNotIn("missing_measurement", db.flags)
        self.assertNotIn("missing_measurement", assets.flags)

    def test_required_category_absent_everywhere_marks_inventory_incomplete(self):
        result = evaluate_inventory(
            [self.volume("db", used=40), self.volume("assets", used=20)],
            [self.measurement("state", "live_state", 40),
             self.measurement("asset", "assets", 20, "assets")],
            ("live_state", "assets", "backups"),
        )
        for volume in result.volumes:
            self.assertEqual(volume.status, "unknown")
            self.assertIn("missing_measurement", volume.flags)
        self.assertIn("missing_measurement", result.flags)

    def test_retained_receipts_can_exhaust_headroom_without_any_deletion_decision(self):
        measurements = [
            self.measurement("state-1", "live_state", 300),
            self.measurement("receipt-1", "retained_receipts", 550),
        ]
        original = list(measurements)
        result = evaluate_inventory(
            [self.volume(watermark=900, reserve=200, used=850)],
            measurements,
            ("live_state", "retained_receipts"),
        )
        db = self.result_for(result)
        self.assertEqual(db.category_bytes["retained_receipts"], 550)
        self.assertEqual(db.classified_bytes, 850)
        self.assertEqual(db.headroom_bytes, 150)
        self.assertEqual(db.headroom_after_reserve_bytes, -50)
        self.assertEqual(db.status, "reserve_pressure")
        self.assertEqual(measurements, original)

    def test_zero_headroom_is_reported_as_exhausted(self):
        result = evaluate_inventory(
            [self.volume(capacity=500, watermark=500, reserve=100, used=500)],
            [self.measurement("all-space", "live_state", 500)],
            ("live_state",),
        )
        db = self.result_for(result)
        self.assertEqual(db.headroom_bytes, 0)
        self.assertEqual(db.headroom_after_reserve_bytes, -100)
        self.assertEqual(db.status, "exhausted")
        self.assertIn("high_watermark_reached", db.flags)

    def test_duplicate_shared_allocation_counts_once_and_is_flagged(self):
        measurements = [
            Measurement("shared-1", "db", ("events", "outbox"), 125),
            Measurement("shared-1", "db", ("events", "outbox"), 125),
        ]
        result = evaluate_inventory([self.volume()], measurements, ("events", "outbox"))
        db = self.result_for(result)
        self.assertEqual(db.classified_bytes, 125)
        self.assertEqual(db.category_bytes["shared"], 125)
        self.assertIn("duplicate_measurement", db.flags)

    def test_conflicting_duplicate_allocation_is_excluded_and_flagged(self):
        result = evaluate_inventory(
            [self.volume()],
            [
                self.measurement("same-id", "live_state", 125),
                self.measurement("same-id", "live_state", 126),
            ],
            ("live_state",),
        )
        db = self.result_for(result)
        self.assertEqual(db.classified_bytes, 0)
        self.assertIn("inconsistent_measurement", db.flags)
        self.assertEqual(db.status, "inconsistent")

    def test_unknown_measurement_and_bounds_remain_unknown(self):
        unknown_measurement = evaluate_inventory(
            [self.volume()], [self.measurement("state", "live_state", None)], ("live_state",)
        )
        unknown_db = self.result_for(unknown_measurement)
        self.assertEqual(unknown_db.status, "unknown")
        self.assertIn("unknown_measurement", unknown_db.flags)

        unknown_bounds = evaluate_inventory(
            [self.volume(capacity=None, watermark=None, reserve=None)],
            [self.measurement("state", "live_state", 10)],
            ("live_state",),
        )
        bounds_db = self.result_for(unknown_bounds)
        self.assertEqual(bounds_db.status, "unknown")
        self.assertIn("unknown_bound", bounds_db.flags)

    def test_missing_categories_are_flagged_without_becoming_classified_bytes(self):
        result = evaluate_inventory(
            [self.volume(used=100)], [self.measurement("state", "live_state", 40)], REQUIRED
        )
        db = self.result_for(result)
        self.assertEqual(db.classified_bytes, 40)
        self.assertEqual(db.unaccounted_bytes, 60)
        self.assertIn("missing_measurement", db.flags)


if __name__ == "__main__":
    unittest.main()
