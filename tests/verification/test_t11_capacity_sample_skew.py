"""Offline tests for independently sampled capacity and usage observations."""

import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_capacity_sample_skew import pair_capacity_samples


def observation(kind, timestamp, value, *, component="api", generation="g1",
                resource="memory", unit="bytes"):
    return {
        "kind": kind,
        "component": component,
        "process_generation": generation,
        "resource": resource,
        "unit": unit,
        "timestamp": timestamp,
        "value": value,
    }


class CapacitySampleSkewTests(unittest.TestCase):
    def pair(self, rows, max_age=10):
        return pair_capacity_samples(rows, max_age)

    def test_unsorted_samples_pair_latest_preceding_capacity_and_keep_skew(self):
        result = self.pair([
            observation("usage", 12, 150),
            observation("capacity", 10, 100),
            observation("capacity", 4, 200),
            observation("usage", 8, 50),
        ])
        self.assertEqual(result["pairs"], [
            {"usage_index": 0, "capacity_index": 1, "skew": 2,
             "usage": 150, "capacity": 100, "ratio_numerator": 3,
             "ratio_denominator": 2},
            {"usage_index": 3, "capacity_index": 2, "skew": 4,
             "usage": 50, "capacity": 200, "ratio_numerator": 1,
             "ratio_denominator": 4},
        ])
        self.assertEqual(result["unmatched"], [])
        self.assertEqual(result["ambiguous"], [])
        self.assertEqual(result["expired"], [])

    def test_equal_time_conflicting_latest_capacities_are_ambiguous(self):
        result = self.pair([
            observation("capacity", 5, 100),
            observation("usage", 5, 60),
            observation("capacity", 5, 120),
        ])
        self.assertEqual(result["pairs"], [])
        self.assertEqual(result["ambiguous"], [{
            "usage_index": 1, "capacity_timestamp": 5, "capacity_indices": [0, 2],
        }])

    def test_equal_time_identical_capacities_are_not_ambiguous(self):
        result = self.pair([
            observation("capacity", 5, 100), observation("capacity", 5, 100),
            observation("usage", 5, 25),
        ])
        pair, = result["pairs"]
        self.assertEqual((pair["capacity_index"], pair["skew"]), (0, 0))

    def test_future_capacity_is_never_used_and_zero_capacity_has_no_ratio(self):
        result = self.pair([
            observation("usage", 3, 1), observation("capacity", 4, 100),
            observation("capacity", 5, 0), observation("usage", 5, 0),
        ])
        self.assertEqual(result["unmatched"], [
            {"usage_index": 0, "reason": "no_preceding_capacity"},
            {"usage_index": 3, "reason": "zero_capacity", "capacity_index": 2},
        ])

    def test_age_limit_is_inclusive_and_older_pair_is_expired(self):
        result = self.pair([
            observation("capacity", 2, 10), observation("usage", 12, 5),
            observation("usage", 13, 5),
        ], max_age=10)
        pair, = result["pairs"]
        self.assertEqual(pair["skew"], 10)
        self.assertEqual(result["expired"], [{
            "usage_index": 2, "capacity_index": 0, "age": 11, "max_age": 10,
        }])

    def test_latest_capacity_tracks_allocation_change(self):
        result = self.pair([
            observation("capacity", 1, 100), observation("capacity", 8, 200),
            observation("usage", 9, 150),
        ])
        pair, = result["pairs"]
        self.assertEqual((pair["capacity_index"], pair["capacity"],
                          pair["ratio_numerator"], pair["ratio_denominator"]),
                         (1, 200, 3, 4))

    def test_component_generation_resource_and_unit_are_independent_keys(self):
        rows = [
            observation("capacity", 1, 100, component="api"),
            observation("capacity", 1, 200, component="worker"),
            observation("capacity", 1, 300, generation="g2"),
            observation("capacity", 1, 400, resource="disk", unit="bytes"),
            observation("usage", 2, 50, component="api"),
            observation("usage", 2, 50, component="worker"),
            observation("usage", 2, 50, generation="g2"),
            observation("usage", 2, 50, resource="disk", unit="bytes"),
            observation("usage", 2, 50, generation="g3"),
        ]
        result = self.pair(rows)
        self.assertEqual([pair["capacity"] for pair in result["pairs"]],
                         [100, 200, 300, 400])
        self.assertEqual(result["unmatched"], [
            {"usage_index": 8, "reason": "no_preceding_capacity"},
        ])

    def test_invalid_records_and_age_are_rejected(self):
        base = observation("usage", 1, 1)
        for changes in (
            {"kind": "other"}, {"timestamp": True}, {"value": -1},
            {"component": ""}, {"process_generation": None}, {"unit": ""},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.pair([{**base, **changes}])
        mismatch = self.pair([
            observation("capacity", 1, 10, unit="bytes"),
            observation("usage", 2, 1, unit="KiB"),
        ])
        self.assertEqual(mismatch["unmatched"], [
            {"usage_index": 1, "reason": "no_preceding_capacity"},
        ])
        for age in (-1, True, 1.0):
            with self.subTest(age=age), self.assertRaises(ValueError):
                self.pair([], age)


if __name__ == "__main__":
    unittest.main()
