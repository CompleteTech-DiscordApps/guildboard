import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_capacity_exposure import compute_capacity_exposure


def sample(timestamp, used, available, *, resource="memory", component="api", process="p1"):
    return {
        "resource": resource,
        "component": component,
        "timestamp": timestamp,
        "used": used,
        "available": available,
        "process_id": process,
    }


class CapacityExposureTests(unittest.TestCase):
    def exposure(self, rows, start=0, end=20, age=10, ratio=(9, 10)):
        return compute_capacity_exposure(rows, start, end, ratio, age)

    def test_irregular_sampling_splits_exact_durations(self):
        result = self.exposure([
            sample(0, 80, 100), sample(3, 90, 100), sample(8, 95, 100),
            sample(15, 10, 100),
        ], end=18, age=8)
        self.assertEqual(result[("memory", "api")], {
            "above": 7, "at": 5, "below": 6, "unknown": 0,
        })

    def test_capacity_drop_with_constant_use_changes_category(self):
        result = self.exposure([sample(0, 70, 100), sample(5, 70, 75)], end=10)
        self.assertEqual(result[("memory", "api")], {
            "above": 5, "at": 0, "below": 5, "unknown": 0,
        })

    def test_zero_capacity_uses_exact_cross_product(self):
        result = self.exposure([sample(0, 0, 0), sample(4, 1, 0)], end=8)
        self.assertEqual(result[("memory", "api")], {
            "above": 4, "at": 4, "below": 0, "unknown": 0,
        })

    def test_identical_timestamps_for_distinct_keys_are_independent(self):
        result = self.exposure([
            sample(0, 90, 100, resource="cpu"),
            sample(0, 20, 100, resource="disk"),
        ], end=5)
        self.assertEqual(result[("cpu", "api")]["at"], 5)
        self.assertEqual(result[("disk", "api")]["below"], 5)

    def test_duplicate_timestamp_for_same_key_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate sample timestamp"):
            self.exposure([sample(3, 90, 100), sample(3, 20, 100)])

    def test_leading_trailing_and_stale_gaps_conserve_interval(self):
        result = self.exposure([sample(4, 95, 100), sample(14, 10, 100)], end=30, age=6)
        self.assertEqual(result[("memory", "api")], {
            "above": 6, "at": 0, "below": 6, "unknown": 18,
        })

    def test_process_reset_does_not_bridge_stale_gap(self):
        result = self.exposure([
            sample(0, 99, 100, process="old"),
            sample(15, 10, 100, process="new"),
        ], end=20, age=5)
        self.assertEqual(result[("memory", "api")], {
            "above": 5, "at": 0, "below": 5, "unknown": 10,
        })

    def test_extreme_integer_values_are_compared_without_float_rounding(self):
        huge = 10**400
        result = self.exposure([
            sample(0, huge * 8, huge * 10),
            sample(2, huge * 9, huge * 10),
            sample(4, huge * 9 + 1, huge * 10),
        ], end=6, age=2)
        self.assertEqual(result[("memory", "api")], {
            "above": 2, "at": 2, "below": 2, "unknown": 0,
        })

    def test_invalid_or_empty_inputs_fail_closed(self):
        for args in (
            ([sample(0, 1, 1)], 0, 0, (9, 10), 2),
            ([sample(0, 1, 1)], 0, 2, (0, 10), 2),
            ([sample(0, 1, 1)], 0, 2, (9, 10), 0),
            ([sample(0, True, 1)], 0, 2, (9, 10), 2),
        ):
            with self.subTest(args=args), self.assertRaises(ValueError):
                compute_capacity_exposure(*args)


if __name__ == "__main__":
    unittest.main()
