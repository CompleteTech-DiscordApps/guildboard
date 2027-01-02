"""Synthetic board write and backup staging observations for GB-T11.02.02.T1."""

from copy import deepcopy
from itertools import combinations_with_replacement
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.verification.t11_staging_interference import (
    MAX_INTERVAL_MS, MAX_OPERATIONS, MAX_PHASES, Operation, Phase, Stamp,
    evaluate_t11_staging_interference_v1 as evaluate,
)


def at(ms, clock=1):
    return None if ms is None else Stamp(ms, clock)


def phase(start, end):
    return Phase(at(start), at(end))


def write(start, end, outcome="success", profile="small"):
    return Operation(profile, at(start), at(end), outcome)


def trial(phases, operations, start=0, end=40):
    return evaluate(at(start), at(end), phases, operations)


class StagingInterferenceTests(unittest.TestCase):
    def test_hand_counted_trial_with_simultaneous_jobs_and_writes(self):
        # The jobs cover [10,18) and [14,22), then [22,26). Their union
        # is [10,26), or 16 ms. Small writes occupy [6,29), or 23 ms.
        phases = [phase(22, 26), phase(14, 22), phase(10, 18)]
        writes = [
            write(10, 13), write(12, 18, "timeout"), write(14, 21),
            write(8, 12), write(17, 24), write(24, 29, "loss"),
            write(6, 10), write(26, 28),
            write(0, 10, "throttle", "stress"), write(10, 11, "success", "stress"),
        ]
        before = deepcopy((phases, writes))
        report = trial(phases, writes)
        self.assertEqual(report["evidence"], "fixture")
        self.assertEqual(report["interpretation"], "observed associations only")
        self.assertEqual((report["trial_ms"], report["staging_ms"], report["outside_ms"],
                          report["unknown_ms"]), (40, 16, 24, 0))
        self.assertEqual(report["classifications"],
                         ("inside",) * 3 + ("crossing",) * 3 + ("outside",) * 3 + ("inside",))
        small = report["profiles"]["small"]
        self.assertEqual((small["operation_count"], small["active_ms"], small["exposed_ms"]),
                         (8, 23, 16))
        # Inside durations 3,6,7. Crossing 4,5,7 with 2+2+7 ms staged.
        # Outside durations 2,4. Nearest rank takes the lower median of two.
        for name, count, exposed, failures, median, tail in (
            ("inside", 3, 16, 1, 6, 7), ("crossing", 3, 11, 1, 5, 7),
            ("outside", 2, 0, 0, 2, 4), ("unclassifiable", 0, 0, 0, None, None),
        ):
            group = small["cohorts"][name]
            self.assertEqual((group["operation_count"], group["sample_count"],
                              group["exposed_operation_ms"], group["failure_count"],
                              group["p50_ms"], group["p95_ms"], group["p99_ms"]),
                             (count, count, exposed, failures, median, tail, tail))
        self.assertEqual(small["delta_from_outside"]["inside"],
                         {"p50_ms": 4, "p95_ms": 3, "p99_ms": 3, "failure_count": 1})
        self.assertEqual(small["delta_from_outside"]["crossing"]["p50_ms"], 3)
        stress = report["profiles"]["stress"]
        self.assertEqual(stress["exposed_ms"], 1)
        self.assertEqual(stress["delta_from_outside"]["inside"],
                         {"p50_ms": -9, "p95_ms": -9, "p99_ms": -9, "failure_count": -1})
        self.assertEqual((phases, writes), before)
        self.assertEqual(trial(phases[::-1], writes[::-1])["profiles"], report["profiles"])

    def test_touching_half_open_edges_and_zero_durations(self):
        report = trial([phase(3, 6), phase(6, 9), phase(12, 12)], [
            write(1, 3), write(3, 6), write(6, 9), write(9, 12), write(5, 7),
            write(2, 10), write(6, 6), write(11, 13),
        ])
        self.assertEqual(report["classifications"], (
            "outside", "inside", "inside", "outside", "crossing", "crossing",
            "unclassifiable", "outside",
        ))
        self.assertEqual(report["staging_ms"], 6)
        groups = report["profiles"]["small"]["cohorts"]
        self.assertEqual(groups["unclassifiable"]["p50_ms"], 0)
        self.assertEqual(groups["crossing"]["exposed_operation_ms"], 8)

    def test_incomplete_phases_do_not_create_false_baselines(self):
        # Unknown on [0,4), [12,15) and [20,40). A measured phase still
        # establishes staging on [15,20) despite the missing end at 12.
        report = trial([phase(None, 4), phase(12, None), phase(15, 20)], [
            write(3, 5), write(4, 12), write(12, 13), write(15, 20),
            write(19, 21), write(25, 26, "loss"),
        ])
        self.assertEqual(report["incomplete_phases"], 2)
        self.assertEqual((report["staging_ms"], report["outside_ms"], report["unknown_ms"]),
                         (5, 8, 27))
        self.assertEqual(report["classifications"], (
            "unclassifiable", "outside", "unclassifiable", "inside",
            "unclassifiable", "unclassifiable",
        ))
        small = report["profiles"]["small"]
        self.assertEqual(small["unknown_ms"], 4)
        self.assertEqual(small["cohorts"]["unclassifiable"]["failure_count"], 1)
        self.assertEqual(small["cohorts"]["outside"]["sample_count"], 1)
        self.assertEqual(trial([phase(None, None)], [])["unknown_ms"], 40)

    def test_missing_and_unfinished_writes_preserve_outcomes(self):
        report = trial([phase(1, 9)], [
            write(None, None, None), write(2, None, None), write(3, None, "timeout"),
            write(None, 10, "rejection"), write(3, 7, None), write(10, 11),
        ])
        small = report["profiles"]["small"]
        groups = small["cohorts"]
        unknown = groups["unclassifiable"]
        self.assertEqual(sum(g["operation_count"] for g in groups.values()), 6)
        self.assertEqual(unknown["operation_count"], 4)
        self.assertEqual(unknown["missing_start_count"], 2)
        self.assertEqual(unknown["unfinished_count"], 2)
        self.assertEqual(unknown["missing_outcome_count"], 2)
        self.assertEqual(unknown["failure_count"], 2)
        self.assertEqual(unknown["outcome_counts"]["timeout"], 1)
        self.assertEqual(unknown["outcome_counts"]["rejection"], 1)
        self.assertEqual(unknown["missing_latency_count"], 4)
        self.assertIsNone(unknown["p99_ms"])
        self.assertEqual(groups["inside"]["missing_outcome_count"], 1)
        self.assertEqual(groups["inside"]["p50_ms"], 4)
        self.assertIsNone(small["delta_from_outside"]["inside"]["failure_count"])

    def test_reset_and_foreign_clock_never_supply_elapsed_time(self):
        # Even apparently increasing timestamps may cross a clock restart.
        report = trial([Phase(at(9), at(12, 2))], [
            write(1, 9), write(9, 12), Operation("small", at(8), at(2, 2), "timeout"),
            Operation("small", at(1, 2), at(5, 2), "success"),
        ])
        self.assertEqual(report["unaligned_phases"], 1)
        self.assertEqual(report["unknown_ms"], 31)
        self.assertEqual(report["classifications"], ("outside",) + ("unclassifiable",) * 3)
        unknown = report["profiles"]["small"]["cohorts"]["unclassifiable"]
        self.assertEqual((unknown["sample_count"], unknown["missing_latency_count"]), (1, 2))
        self.assertEqual(unknown["failure_count"], 1)
        with self.assertRaises(ValueError):
            evaluate(at(0), at(40, 2), [], [])

    def test_clipped_trial_entirely_within_staging_has_no_comparator(self):
        report = trial([phase(0, 100), phase(11, 13)], [
            write(10, 20, "conflict"), write(11, 12), write(9, 13), write(17, 22),
        ], start=10, end=20)
        self.assertEqual((report["staging_ms"], report["outside_ms"]), (10, 0))
        self.assertEqual(report["classifications"],
                         ("inside", "inside", "unclassifiable", "unclassifiable"))
        small = report["profiles"]["small"]
        self.assertIsNone(small["cohorts"]["outside"]["p95_ms"])
        self.assertTrue(all(v is None for v in small["delta_from_outside"]["inside"].values()))
        self.assertEqual(small["cohorts"]["unclassifiable"]["missing_latency_count"], 2)

    def test_nearest_ranks_and_no_comparison_across_profiles(self):
        writes = [write(0, n) for n in range(100, 0, -1)]
        writes.append(write(100, 101, "success", "baseline"))
        profiles = trial([phase(0, 100)], writes, end=101)["profiles"]
        inside = profiles["small"]["cohorts"]["inside"]
        self.assertEqual((inside["p50_ms"], inside["p95_ms"], inside["p99_ms"]), (50, 95, 99))
        for profile in profiles.values():
            self.assertIsNone(profile["delta_from_outside"]["inside"]["p95_ms"])

    def test_no_staging_and_empty_input(self):
        self.assertEqual(trial([], [])["profiles"], {})
        report = trial([], [write(1, 3)])
        self.assertEqual(report["outside_ms"], 40)
        self.assertEqual(report["classifications"], ("outside",))
        self.assertIsNone(report["profiles"]["small"]["delta_from_outside"]["inside"]["p50_ms"])

    def test_small_intervals_against_direct_millisecond_sets(self):
        spans = [(i, j) for i in range(5) for j in range(i + 1, 6)]
        writes = [write(i, j) for i, j in spans]
        for a, b in combinations_with_replacement(spans, 2):
            jobs = [set(range(*a)), set(range(*b))]
            staged = jobs[0] | jobs[1]
            expected = []
            exposure = 0
            for i, j in spans:
                active = set(range(i, j))
                exposure += len(staged & active)
                expected.append("inside" if any(active <= job for job in jobs)
                                else "crossing" if active & staged else "outside")
            with self.subTest(a=a, b=b):
                report = trial([phase(*a), phase(*b)], writes, end=5)
                self.assertEqual(report["classifications"], tuple(expected))
                self.assertEqual(report["staging_ms"], len(staged))
                groups = report["profiles"]["small"]["cohorts"]
                self.assertEqual(sum(g["exposed_operation_ms"] for g in groups.values()), exposure)

    def test_disjoint_gaps_and_overlapping_jobs_near_timestamp_limit(self):
        end = 2**53 - 1
        # After clipping and merging, staging is [0,5) and [7,10)
        # relative to the start. Both profiles share the same gaps.
        start = end - 10
        phases = [phase(start - 1, start + 4), phase(start + 1, start + 5),
                  phase(start + 7, end), phase(start + 7, end)]
        report = trial(phases, [
            write(start + 2, start + 9), write(start + 5, start + 7),
            write(start + 4, start + 8, "timeout", "hot-board"),
        ], start, end)
        self.assertEqual((report["staging_ms"], report["outside_ms"]), (8, 2))
        self.assertEqual(report["classifications"], ("crossing", "outside", "crossing"))
        self.assertEqual(report["profiles"]["small"]["exposed_ms"], 5)
        self.assertEqual(report["profiles"]["hot-board"]["exposed_ms"], 2)

    def test_batch_limits_with_many_crossings(self):
        end = 2 * MAX_PHASES
        phases = [phase(i, i + 1) for i in range(0, end, 2)]
        writes = [write(0, end)] * MAX_OPERATIONS
        small = trial(phases, writes, end=end)["profiles"]["small"]
        self.assertEqual((small["active_ms"], small["exposed_ms"]), (end, MAX_PHASES))
        crossing = small["cohorts"]["crossing"]
        self.assertEqual(crossing["operation_count"], MAX_OPERATIONS)
        self.assertEqual(crossing["exposed_operation_ms"], MAX_OPERATIONS * MAX_PHASES)

    def test_invalid_inputs_are_bounded_and_do_not_echo_or_mutate(self):
        valid = write(1, 3)
        for phases, writes in (
            ([phase(8, 5)], []), ([phase(1, False)], []), ([phase(2, 2**53)], []),
            ([Phase(at(1, "private-value"), at(2))], []), ([None], []),
            ([], [write(6, 5)]), ([], [write(-1, 1)]), ([], [write(1, 2.0)]),
            ([], [write(1, 3, "private-value")]), ([], [write(1, 3, profile="private-value")]),
            ([], [write(1, 3, profile=[])]), ([], [valid, None]),
        ):
            before = deepcopy((phases, writes))
            with self.assertRaises(ValueError) as error:
                trial(phases, writes)
            self.assertNotIn("private-value", str(error.exception))
            self.assertEqual((phases, writes), before)
        for start, end in ((2, 2), (2, 1), (0, MAX_INTERVAL_MS + 1), (None, 1), (0, True)):
            with self.assertRaises(ValueError):
                trial([], [], start, end)
        for phases, writes in ((iter(()), []), ([], {}), ([phase(0, 1)] * (MAX_PHASES + 1), []),
                               ([], [valid] * (MAX_OPERATIONS + 1))):
            with self.assertRaises(ValueError):
                trial(phases, writes)


if __name__ == "__main__":
    unittest.main()
