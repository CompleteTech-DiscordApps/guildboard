"""Offline examples for GB-T11.02.02.T1 capacity comparisons."""

import sys
import unittest
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
try:
    from scripts.verification.t11_capacity_denominator_change import (
        CapacitySample,
        analyze_capacity_changes,
    )
finally:
    sys.path.pop(0)


def sample(slot, used=40, capacity=100, **changes):
    row = CapacitySample(
        deployment="fixture", profile="steady", run_id="first",
        resource="cpu", unit="millicores", start_utc_ms=slot * 300_000,
        end_utc_ms=(slot + 1) * 300_000, complete=True, used=used, capacity=capacity,
    )
    return replace(row, **changes)


class CapacityChangeTests(unittest.TestCase):
    def test_rises_distinguish_capacity_use_and_mixed_movement(self):
        result = analyze_capacity_changes([
            sample(0), sample(1, 40, 80), sample(2, 50, 80),
            sample(3, 60, 75), sample(4, 50, 60), sample(5, 55, 65),
        ])
        self.assertEqual(result["pairs"][0], {
            "from_index": 0, "to_index": 1, "resource": "cpu", "unit": "millicores",
            "used_delta": 0, "capacity_delta": -20,
            "headroom_before": 60, "headroom_after": 40,
            "utilization": "rising", "movement": "capacity_only",
        })
        self.assertEqual(
            [(p["used_delta"], p["capacity_delta"], p["movement"]) for p in result["pairs"][1:]],
            [(10, 0, "use_only"), (10, -5, "mixed"), (-10, -15, "mixed"), (5, 5, "mixed")],
        )
        self.assertEqual(result["rise_counts"], {"capacity_only": 1, "use_only": 1, "mixed": 3})

    def test_equal_utilization_preserves_absolute_headroom_and_direction(self):
        rows = [sample(i, u, c, resource="disk", unit="bytes")
                for i, (u, c) in enumerate([(2, 3), (6, 9), (4, 6), (4, 6)])]
        result = analyze_capacity_changes(rows)
        self.assertEqual([p["utilization"] for p in result["pairs"]], ["unchanged"] * 3)
        self.assertEqual(
            [(p["used_delta"], p["capacity_delta"], p["headroom_before"], p["headroom_after"])
             for p in result["pairs"]],
            [(4, 6, 1, 3), (-2, -3, 3, 2), (0, 0, 2, 2)],
        )
        self.assertEqual(result["pairs"][-1]["movement"], "unchanged")
        self.assertEqual(sum(result["rise_counts"].values()), 0)

    def test_capacity_growth_can_outpace_use_and_zero_use_stays_flat(self):
        result = analyze_capacity_changes([
            sample(0), sample(1, 50, 200), sample(2, 0, 200), sample(3, 0, 100),
        ])
        self.assertEqual([p["utilization"] for p in result["pairs"]],
                         ["falling", "falling", "unchanged"])
        self.assertEqual(sum(result["rise_counts"].values()), 0)

    def test_safe_integers_with_cross_products_one_apart(self):
        limit = 2**53 - 1
        rows = [sample(i, c - 1, c, resource="memory", unit="bytes")
                for i, c in enumerate([limit - 1, limit, limit - 1])]
        result = analyze_capacity_changes(rows)
        self.assertEqual([p["utilization"] for p in result["pairs"]], ["rising", "falling"])
        self.assertEqual(result["rise_counts"]["mixed"], 1)

    def test_interleaved_series_keep_separate_baselines_and_hide_scope(self):
        scopes = [
            {}, {"deployment": "private-a"}, {"profile": "private-b"},
            {"resource": "memory", "unit": "bytes"}, {"resource": "disk", "unit": "bytes"},
        ]
        rows = [sample(slot, 10 + i * slot, run_id="private-c", **scope)
                for slot in (0, 1) for i, scope in enumerate(scopes)]
        result = analyze_capacity_changes(rows)
        self.assertEqual(
            [(p["from_index"], p["to_index"], p["used_delta"], p["unit"]) for p in result["pairs"]],
            [(0, 5, 0, "millicores"), (1, 6, 1, "millicores"), (2, 7, 2, "millicores"),
             (3, 8, 3, "bytes"), (4, 9, 4, "bytes")],
        )
        self.assertNotIn("private-", repr(result))

    def test_restarts_and_gaps_start_new_series(self):
        rows = [sample(0), sample(1, 10, run_id="second"), sample(2, 11, run_id="second"),
                sample(3), sample(5, 70), sample(6, 67)]
        result = analyze_capacity_changes(rows)
        self.assertEqual(result["baseline_count"], 4)
        self.assertEqual([p["used_delta"] for p in result["pairs"]], [1, -3])

    def test_missing_incomplete_or_zero_capacity_breaks_both_pairs(self):
        for changes in ({"used": None}, {"capacity": None}, {"complete": False},
                        {"capacity": 0}, {"used": 0, "capacity": 0}):
            with self.subTest(changes=changes):
                result = analyze_capacity_changes([
                    sample(0), sample(1, **changes), sample(2), sample(3, 41),
                ])
                self.assertEqual(result["unavailable_count"], 1)
                self.assertEqual(result["baseline_count"], 2)
                pair, = result["pairs"]
                self.assertEqual((pair["from_index"], pair["to_index"]), (2, 3))

    def test_empty_and_single_sample_have_no_comparisons(self):
        for rows in ([], (sample(0),)):
            result = analyze_capacity_changes(rows)
            self.assertEqual(result["baseline_count"], len(rows))
            self.assertEqual(result["pairs"], [])

    def test_duplicate_or_reversed_windows_rejected_even_after_loss_or_restart(self):
        for last in (sample(1), sample(0), sample(1, run_id="second")):
            with self.assertRaises(ValueError):
                analyze_capacity_changes([sample(1, capacity=0), last])
        with self.assertRaises(ValueError):
            analyze_capacity_changes([sample(1), sample(0)])

    def test_rejects_incompatible_units_and_mismatched_windows_without_echo(self):
        for changes in ({"unit": "bytes"}, {"resource": "disk"}, {"resource": "memory"},
                        {"unit": "private-value"}, {"resource": "private-value"},
                        {"start_utc_ms": 300_001, "end_utc_ms": 600_001},
                        {"end_utc_ms": 900_000}, {"end_utc_ms": 300_000}):
            with self.subTest(changes=changes), self.assertRaises(ValueError) as error:
                analyze_capacity_changes([sample(0), sample(1, **changes)])
            self.assertNotIn("private-value", str(error.exception))

    def test_rejects_malformed_or_unbounded_evidence(self):
        for field in ("used", "capacity", "start_utc_ms", "end_utc_ms"):
            for value in (True, -1, 1.0, 2**53):
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    analyze_capacity_changes([sample(0, **{field: value})])
        for changes in ({"deployment": " "}, {"profile": "x" * 129}, {"run_id": None},
                        {"complete": 1}, {"resource": []}, {"unit": None}):
            with self.assertRaises(ValueError):
                analyze_capacity_changes([sample(0, **changes)])
        for invalid in (None, [{}]):
            with self.assertRaises(ValueError):
                analyze_capacity_changes(invalid)

    def test_batch_limit_with_otherwise_valid_windows(self):
        rows = [sample(i, complete=False) for i in range(10_000)]
        self.assertEqual(analyze_capacity_changes(rows)["unavailable_count"], len(rows))
        with self.assertRaises(ValueError):
            analyze_capacity_changes(rows + [sample(10_000)])


if __name__ == "__main__":
    unittest.main()
