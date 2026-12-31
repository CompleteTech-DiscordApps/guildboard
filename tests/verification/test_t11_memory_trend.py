import unittest

from scripts.verification.t11_memory_trend import analyze_memory_trend


def sample(cycle, resident, allocatable=1000, *, offset=50, process="p1", cohort="steady", point="baseline", start=None):
    if start is None:
        start = cycle * 1000
    return {
        "process": process,
        "cohort": cohort,
        "cycle": cycle,
        "point": point,
        "cycle_start_ns": start,
        "timestamp_ns": start + offset,
        "resident_bytes": resident,
        "allocatable_bytes": allocatable,
    }


class MemoryTrendTests(unittest.TestCase):
    def test_alternating_peaks_compare_stable_baseline_only(self):
        rows = [
            sample(0, 100), sample(0, 900, point="peak"),
            sample(1, 100), sample(1, 950, point="peak"),
            sample(2, 100), sample(2, 910, point="peak"),
        ]
        result = analyze_memory_trend(rows, sampling_tolerance_ns=0)
        self.assertEqual(result["paired_count"], 4)
        self.assertEqual(result["worst_increase_bytes"], 50)
        self.assertEqual(result["pairs"][0]["point"], "baseline")
        peak = [pair for pair in result["pairs"] if pair["point"] == "peak"]
        self.assertEqual(peak[0]["resident_delta_bytes"], 50)

    def test_rising_baselines_and_capacity_changes_are_separate(self):
        result = analyze_memory_trend(
            [sample(0, 100, 1000), sample(1, 120, 900), sample(2, 160, 800)],
            sampling_tolerance_ns=0,
        )
        self.assertEqual([p["resident_delta_bytes"] for p in result["pairs"]], [20, 40])
        self.assertEqual([p["allocatable_delta_bytes"] for p in result["pairs"]], [-100, -100])
        self.assertEqual(result["worst_increase_bytes"], 40)

    def test_process_reset_never_pairs_across_processes(self):
        rows = [sample(0, 100, process="old"), sample(1, 200, process="old"),
                sample(0, 5, process="new"), sample(1, 6, process="new")]
        result = analyze_memory_trend(rows, sampling_tolerance_ns=0)
        self.assertEqual(result["paired_count"], 2)
        self.assertTrue(all(p["process"] in {"old", "new"} for p in result["pairs"]))
        self.assertNotIn(195, [p["resident_delta_bytes"] for p in result["pairs"]])

    def test_missing_cycle_is_counted_without_bridging(self):
        result = analyze_memory_trend([sample(0, 100), sample(2, 130)], sampling_tolerance_ns=0)
        self.assertEqual(result["paired_count"], 0)
        self.assertEqual(result["missing_pairs"], 2)
        self.assertEqual(result["pairs"], [])

    def test_missing_leading_and_trailing_point_cycles_use_cohort_coverage(self):
        rows = [
            sample(0, 100), sample(1, 110), sample(2, 120),
            sample(0, 900, point="peak"), sample(1, 910, point="peak"),
        ]
        trailing = analyze_memory_trend(rows, sampling_tolerance_ns=0)
        self.assertEqual(trailing["paired_count"], 3)
        self.assertEqual(trailing["missing_pairs"], 1)

        leading_rows = [
            sample(0, 100), sample(1, 110), sample(2, 120),
            sample(1, 910, point="peak"), sample(2, 920, point="peak"),
        ]
        leading = analyze_memory_trend(leading_rows, sampling_tolerance_ns=0)
        self.assertEqual(leading["paired_count"], 3)
        self.assertEqual(leading["missing_pairs"], 1)

    def test_expected_range_counts_cycle_absent_for_every_point(self):
        rows = [sample(0, 100), sample(1, 110)]
        result = analyze_memory_trend(
            rows, sampling_tolerance_ns=0, expected_cycle_range=(0, 2)
        )
        self.assertEqual(result["paired_count"], 1)
        self.assertEqual(result["missing_pairs"], 1)

    def test_expected_cycle_range_is_validated(self):
        with self.assertRaises(ValueError):
            analyze_memory_trend([], sampling_tolerance_ns=0, expected_cycle_range=(2, 1))
        with self.assertRaises(ValueError):
            analyze_memory_trend([sample(2, 100)], sampling_tolerance_ns=0,
                                 expected_cycle_range=(0, 1))

    def test_duplicate_timestamps_make_pair_ambiguous(self):
        rows = [sample(0, 100), sample(1, 120), sample(1, 120)]
        result = analyze_memory_trend(rows, sampling_tolerance_ns=0)
        self.assertEqual(result["ambiguous_pairs"], 1)
        self.assertEqual(result["paired_count"], 0)

    def test_irregular_spacing_uses_cycle_offsets_and_tolerance(self):
        rows = [sample(0, 100, offset=40), sample(1, 120, offset=50),
                sample(2, 150, offset=75)]
        result = analyze_memory_trend(rows, sampling_tolerance_ns=10)
        self.assertEqual(result["paired_count"], 1)
        self.assertEqual(result["incomparable_pairs"], 1)
        self.assertEqual(result["pairs"][0]["resident_delta_bytes"], 20)

    def test_invalid_integer_inputs_are_rejected(self):
        row = sample(0, 100)
        row["resident_bytes"] = True
        with self.assertRaises(ValueError):
            analyze_memory_trend([row], sampling_tolerance_ns=0)
        with self.assertRaises(ValueError):
            analyze_memory_trend([], sampling_tolerance_ns=-1)


if __name__ == "__main__":
    unittest.main()
