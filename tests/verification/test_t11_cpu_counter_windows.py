import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_cpu_counter_windows import CpuSample, build_intervals, combine_window


class CpuCounterWindowTests(unittest.TestCase):
    def test_unequal_sampling_intervals_combine_weighted_raw_totals(self):
        intervals = build_intervals([
            CpuSample(0, 0, 2, "proc-a"),
            CpuSample(2, 2, 2, "proc-a"),
            CpuSample(7, 7, 2, "proc-a"),
        ])
        window = combine_window(intervals)
        self.assertEqual([item.elapsed_seconds for item in intervals], [2, 5])
        self.assertEqual([item.process_cpu_seconds for item in intervals], [2, 5])
        self.assertEqual(window.process_cpu_seconds, 7)
        self.assertEqual(window.elapsed_seconds, 7)
        self.assertEqual(window.utilization_percent, 50)

    def test_two_busy_cores_distinct_from_normalized_percentage(self):
        interval, = build_intervals([
            CpuSample(10, 4, 1, "proc-a"),
            CpuSample(12, 8, 1, "proc-a"),
        ])
        self.assertEqual(interval.cpu_cores_used, 2)
        self.assertEqual(interval.utilization_percent, 200)

    def test_fractional_allocation_and_weighted_allocation_window(self):
        intervals = build_intervals([
            CpuSample(0, 0, 0.5, "proc-a"),
            CpuSample(2, 0.5, 0.5, "proc-a"),
            CpuSample(5, 1.25, 1.5, "proc-a", allocation_boundary=True),
            CpuSample(8, 3.5, 1.5, "proc-a"),
        ])
        self.assertEqual(intervals[0].utilization_percent, 50)
        self.assertEqual(intervals[1].available_cpus, 0.5)
        self.assertEqual(intervals[2].available_cpus, 1.5)
        self.assertTrue(intervals[1].eligible)
        window = combine_window(intervals)
        self.assertEqual(window.process_cpu_seconds, 3.5)
        self.assertEqual(window.available_cpu_seconds, 7)
        self.assertEqual(window.utilization_percent, 50)

    def test_allocation_change_without_boundary_is_ineligible(self):
        interval, = build_intervals([
            CpuSample(0, 0, 1, "proc-a"),
            CpuSample(2, 1, 2, "proc-a"),
        ])
        self.assertIn("allocation_change_without_boundary", interval.flags)
        self.assertIsNone(interval.utilization_percent)
        self.assertFalse(combine_window([interval]).complete)

    def test_exact_process_restart_does_not_difference_counter_across_processes(self):
        intervals = build_intervals([
            CpuSample(0, 90, 1, "pid-7-start-a"),
            CpuSample(2, 0, 1, "pid-7-start-b"),
            CpuSample(4, 1, 1, "pid-7-start-b"),
        ])
        self.assertEqual(intervals[0].flags, ("process_restart",))
        self.assertIsNone(intervals[0].process_cpu_seconds)
        self.assertEqual(intervals[1].process_cpu_seconds, 1)
        self.assertEqual(intervals[1].utilization_percent, 50)

    def test_missing_coverage_is_preserved_and_not_normalized(self):
        interval, = build_intervals([
            CpuSample(0, 0, 1, "proc-a"),
            CpuSample(3, 2, 1, "proc-a", coverage_complete=False),
        ])
        self.assertIn("missing_coverage", interval.flags)
        self.assertEqual(interval.process_cpu_seconds, 2)
        self.assertEqual(interval.elapsed_seconds, 3)
        self.assertIsNone(interval.utilization_percent)
        window = combine_window([interval])
        self.assertFalse(window.complete)
        self.assertEqual(window.process_cpu_seconds, 2)
        self.assertIsNone(window.utilization_percent)

    def test_invalid_elapsed_interval_keeps_cpu_delta_in_raw_window_total(self):
        intervals = build_intervals([
            CpuSample(0, 0, 1, "proc-a"),
            CpuSample(2, 1, 1, "proc-a"),
            CpuSample(2, 2, 1, "proc-a"),
            CpuSample(4, 4, 1, "proc-a"),
        ])
        window = combine_window(intervals)
        self.assertEqual([item.process_cpu_seconds for item in intervals], [1, 1, 2])
        self.assertEqual([item.elapsed_seconds for item in intervals], [2, None, 2])
        self.assertEqual(window.process_cpu_seconds, 4)
        self.assertEqual(window.elapsed_seconds, 4)
        self.assertFalse(window.complete)
        self.assertIn("invalid_elapsed_time", window.flags)
        self.assertIsNone(window.utilization_percent)

    def test_counter_regression_is_reported_without_clamping(self):
        interval, = build_intervals([
            CpuSample(0, 5, 1, "proc-a"),
            CpuSample(1, 4, 1, "proc-a"),
        ])
        self.assertIn("counter_regression", interval.flags)
        self.assertEqual(interval.process_cpu_seconds, -1)
        self.assertIsNone(interval.utilization_percent)

    def test_invalid_allocation_and_nonmonotonic_time_rejected(self):
        with self.assertRaisesRegex(ValueError, "available_cpus"):
            build_intervals([CpuSample(0, 0, 0, "proc-a")])
        interval, = build_intervals([
            CpuSample(2, 0, 1, "proc-a"),
            CpuSample(2, 1, 1, "proc-a"),
        ])
        self.assertIn("invalid_elapsed_time", interval.flags)
        self.assertIsNone(interval.elapsed_seconds)
        self.assertIsNone(interval.utilization_percent)


if __name__ == "__main__":
    unittest.main()
