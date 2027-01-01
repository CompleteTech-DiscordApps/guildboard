"""Hand-calculated offline disk I/O counter windows for GB-T11.02.02.T1."""

import sys
import unittest
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
try:
    from scripts.verification.t11_disk_io_windows import (
        DeviceIOSample,
        analyze_disk_io_windows,
    )
finally:
    sys.path.pop(0)


SECOND = 1_000_000_000


def sample(timestamp, read=0, written=0, read_ops=0, write_ops=0, **changes):
    row = DeviceIOSample(
        device="nvme-a", generation="gen-a", run_id="run-a",
        timestamp_ns=timestamp, read_bytes=read, written_bytes=written,
        read_completed=read_ops, write_completed=write_ops,
    )
    return replace(row, **changes)


class DiskIOWindowsTests(unittest.TestCase):
    def test_adjacent_deltas_duration_throughput_and_mean_request_size(self):
        result = analyze_disk_io_windows([
            sample(0, 100, 200, 2, 2),
            sample(2 * SECOND, 500, 300, 4, 3),
        ], max_gap_ns=2 * SECOND)
        self.assertEqual(result["intervals"], [{
            "device": "nvme-a", "from_index": 0, "to_index": 1,
            "duration_ns": 2 * SECOND,
            "read_bytes": 400, "written_bytes": 100,
            "read_completed": 2, "write_completed": 1,
            "read_bytes_per_second": {"numerator": 400_000_000_000, "denominator": 2_000_000_000},
            "written_bytes_per_second": {"numerator": 100_000_000_000, "denominator": 2_000_000_000},
            "bytes_per_completed_request": {"numerator": 500, "denominator": 3},
            "state": "active",
        }])
        self.assertEqual(result["active_count"], 1)
        self.assertEqual(result["idle_count"], 0)

    def test_idle_is_distinct_from_missing_gap_reset_restart_and_replacement(self):
        rows = [
            sample(0, 10, 20, 1, 1),
            sample(SECOND, 10, 20, 1, 1),  # idle
            sample(2 * SECOND, 1, 20, 1, 1),  # counter reset
            sample(3 * SECOND, 900, 900, 90, 90, run_id="run-b"),  # restart
            sample(4 * SECOND, 901, 900, 90, 90, generation="gen-b"),  # replacement
            sample(5 * SECOND, None, 1, 1, 1, generation="gen-b"),  # missing
            sample(8 * SECOND, 900, 900, 90, 90, generation="gen-b"),  # long gap
        ]
        result = analyze_disk_io_windows(rows, max_gap_ns=SECOND)
        self.assertEqual(result["boundary_counts"], {
            "baseline": 1, "restart": 1, "replacement": 1,
            "gap": 1, "missing": 1, "reset": 1,
        })
        self.assertEqual([(i["from_index"], i["to_index"], i["state"])
                          for i in result["intervals"]], [(0, 1, "idle")])

    def test_restart_with_larger_counters_does_not_create_a_false_spike(self):
        result = analyze_disk_io_windows([
            sample(0, 10, 20, 1, 1),
            sample(SECOND, 50_000, 80_000, 500, 800, run_id="restarted"),
            sample(2 * SECOND, 50_010, 80_020, 501, 802, run_id="restarted"),
        ], max_gap_ns=SECOND)
        self.assertEqual(result["boundary_counts"]["restart"], 1)
        self.assertEqual(len(result["intervals"]), 1)
        self.assertEqual(result["intervals"][0]["read_bytes"], 10)
        self.assertEqual(result["intervals"][0]["written_bytes"], 20)

    def test_exact_gap_tolerance_is_inclusive(self):
        accepted = analyze_disk_io_windows(
            [sample(0), sample(2 * SECOND, read=1)], max_gap_ns=2 * SECOND
        )
        rejected = analyze_disk_io_windows(
            [sample(0), sample(2 * SECOND + 1, read=1)], max_gap_ns=2 * SECOND
        )
        self.assertEqual(len(accepted["intervals"]), 1)
        self.assertEqual(rejected["boundary_counts"]["gap"], 1)
        self.assertEqual(rejected["intervals"], [])

    def test_zero_completions_returns_unavailable_mean(self):
        result = analyze_disk_io_windows(
            [sample(0), sample(SECOND, read=8, written=12)], max_gap_ns=SECOND
        )
        interval, = result["intervals"]
        self.assertIsNone(interval["bytes_per_completed_request"])
        self.assertEqual(interval["read_bytes_per_second"],
                         {"numerator": 8 * SECOND, "denominator": SECOND})

    def test_large_integer_counters_remain_exact(self):
        huge = 10**40
        result = analyze_disk_io_windows([
            sample(4, read=huge, written=huge),
            sample(4 + SECOND, read=huge + 7, written=huge + 11,
                   read_ops=3, write_ops=1),
        ], max_gap_ns=SECOND)
        interval, = result["intervals"]
        self.assertEqual((interval["read_bytes"], interval["written_bytes"]), (7, 11))
        self.assertEqual(interval["bytes_per_completed_request"], {"numerator": 18, "denominator": 4})

    def test_interleaved_devices_have_independent_baselines_and_order(self):
        rows = [
            sample(0, read=100),
            sample(0, read=10, device="nvme-b"),
            sample(SECOND, read=120),
            sample(2 * SECOND, read=15, device="nvme-b"),
        ]
        result = analyze_disk_io_windows(rows, max_gap_ns=2 * SECOND)
        self.assertEqual([(row["device"], row["from_index"], row["to_index"], row["read_bytes"])
                          for row in result["intervals"]],
                         [("nvme-a", 0, 2, 20), ("nvme-b", 1, 3, 5)])
        self.assertNotIn("generation", repr(result))
        self.assertNotIn("run-a", repr(result))

    def test_irregular_sampling_preserves_each_duration_without_averaging_rates(self):
        result = analyze_disk_io_windows([
            sample(0), sample(SECOND, read=10), sample(4 * SECOND, read=50),
        ], max_gap_ns=4 * SECOND)
        self.assertEqual([(row["duration_ns"], row["read_bytes"], row["read_bytes_per_second"])
                          for row in result["intervals"]], [
            (SECOND, 10, {"numerator": 10 * SECOND, "denominator": SECOND}),
            (3 * SECOND, 40, {"numerator": 40 * SECOND, "denominator": 3 * SECOND}),
        ])
        self.assertNotIn("average", result)

    def test_malformed_samples_and_nonincreasing_device_times_are_rejected(self):
        for value in (True, -1, 1.0):
            with self.subTest(value=value), self.assertRaises(ValueError):
                analyze_disk_io_windows([sample(0, read=value)], max_gap_ns=SECOND)
        with self.assertRaises(ValueError):
            analyze_disk_io_windows([sample(SECOND), sample(SECOND)], max_gap_ns=SECOND)
        with self.assertRaises(ValueError):
            analyze_disk_io_windows([sample(0)], max_gap_ns=-1)
        with self.assertRaises(ValueError):
            analyze_disk_io_windows(None, max_gap_ns=SECOND)


if __name__ == "__main__":
    unittest.main()
