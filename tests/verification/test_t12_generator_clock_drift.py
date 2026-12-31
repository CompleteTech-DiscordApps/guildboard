"""Synthetic reference brackets for the generator clock diagnostic."""

import unittest
from fractions import Fraction
from itertools import product

from scripts.verification.t12_generator_clock_drift import MAX_SAMPLES, assess_clock_drift


def assess(traces, **overrides):
    options = dict(run_ns=(100, 300), max_gap_ns=100,
                   max_uncertainty_ns=4, max_drift_ppm=0)
    return assess_clock_drift(traces, **{**options, **overrides})


def generator(samples, **bounds):
    return assess({"g": samples}, **bounds).generators["g"]


def statuses(report):
    return [span.status for span in report.intervals]


class GeneratorClockDriftTests(unittest.TestCase):
    def test_independent_constant_signed_offsets_cover_the_same_run(self):
        report = assess({
            "fast": [(110, (96, 100)), (210, (196, 200)), (310, (296, 300)),
                     (410, (396, 400))],
            "slow": [(40, (100, 100)), (140, (200, 200)), (240, (300, 300))],
        })
        self.assertTrue(report.full_run_consistent)
        for name, offset in (("fast", (-14, -10)), ("slow", (60, 60))):
            row = report.generators[name]
            self.assertTrue(row.full_run_consistent)
            self.assertEqual(set(row.offsets_ns), {offset})
            self.assertTrue(all(span.minimum_drift_ns == 0 for span in row.intervals))

    def test_slow_divergence_at_exact_rate_limit_and_one_ns_over(self):
        origin = 2**63 + 101
        step = 1_000_000_000
        samples = [(origin + i * step, (ref, ref)) for i, ref in enumerate(
            [origin, origin + step + 1000, origin + 2 * step + 2001])]
        row = generator(samples, run_ns=(origin, origin + 2 * step),
                        max_gap_ns=step, max_drift_ppm=1)
        self.assertEqual(statuses(row), ["consistent", "excessive_drift"])
        self.assertEqual(row.offsets_ns[-1], (2001, 2001))
        self.assertEqual(row.intervals[0].minimum_drift_ppm, 1)
        self.assertEqual(row.intervals[1].minimum_drift_ppm, Fraction(1001, 1000))
        self.assertFalse(row.full_run_consistent)

    def test_minimum_is_distance_between_closed_ranges_in_either_direction(self):
        for low, expected in ((5, 1), (4, 0), (1, 0), (-4, 0), (-7, 3)):
            with self.subTest(low=low):
                row = generator([(100, (100, 104)), (200, (200 + low, 204 + low))])
                self.assertEqual(row.intervals[0].minimum_drift_ns, expected)
                self.assertEqual(statuses(row), ["excessive_drift" if expected else "consistent"])

    def test_pairwise_touching_does_not_imply_a_common_offset(self):
        row = generator([(100, (98, 100)), (200, (200, 202)), (300, (302, 304))])
        self.assertEqual([s.minimum_drift_ns for s in row.intervals], [0, 0])
        self.assertEqual(statuses(row), ["consistent", "inconsistent_history"])
        self.assertFalse(row.full_run_consistent)

    def test_fractional_drift_budget_accumulates_without_rounding(self):
        row = generator([(0, (100, 100)), (100, (200, 201)), (200, (301, 301))],
                        max_drift_ppm=5000)
        self.assertTrue(row.full_run_consistent)

    def test_small_traces_match_enumerated_offset_histories(self):
        # With an integral 1 ns budget per step, every feasible history
        # can be rounded down to an integral one without violating a bound.
        ranges = [(0, 0), (0, 2), (1, 3), (3, 3)]
        for brackets in product(ranges, repeat=3):
            trace = [(t, (t + lo, t + hi))
                     for t, (lo, hi) in zip((100, 200, 300), brackets)]
            choices = [range(lo, hi + 1) for lo, hi in brackets]
            feasible = any(abs(a - b) <= 1 and abs(b - c) <= 1
                           for a, b, c in product(*choices))
            row = generator(trace, run_ns=(103, 300), max_drift_ppm=10_000)
            self.assertEqual(row.full_run_consistent, feasible, brackets)

    def test_reset_restarts_only_that_generator_and_preserves_the_break(self):
        control = [(0, (100, 100)), (100, (200, 200)), (200, (300, 300))]
        for reset in (0, 90):
            traces = {"control": control, "other": [
                (90, (100, 100)), (reset, (200, 200)), (reset + 100, (300, 300))]}
            report = assess(traces)
            self.assertFalse(report.full_run_consistent)
            self.assertEqual(report.generators["control"], generator(control))
            row = report.generators["other"]
            self.assertEqual(statuses(row), ["reset", "consistent"])
            self.assertIsNone(row.intervals[0].minimum_drift_ns)
            self.assertEqual(row.intervals[1].minimum_drift_ns, 0)
            self.assertFalse(row.full_run_consistent)

    def test_unusable_bracket_blocks_both_neighbors_without_bridging(self):
        for bracket, reason, offset in (
            (None, "missing_calibration", None),
            ((200, None), "missing_calibration", None),
            ((201, 200), "crossed_clocks", None),
            ((200, 205), "excessive_uncertainty", (0, 5)),
        ):
            with self.subTest(bracket=bracket):
                row = generator([(100, (100, 100)), (200, bracket),
                                 (300, (300, 300)), (400, (400, 400))])
                self.assertEqual(statuses(row), [reason, reason, "consistent"])
                self.assertEqual(row.offsets_ns[1], offset)
                self.assertFalse(row.full_run_consistent)
                for interval in row.intervals[:2]:
                    self.assertIsNone(interval.minimum_drift_ns)
                    self.assertIsNone(interval.minimum_drift_ppm)

    def test_crossed_reference_observations_are_never_sorted(self):
        for bracket in ((90, 92), (102, 105)):
            row = generator([(10, (100, 104)), (20, bracket)])
            self.assertEqual(statuses(row), ["crossed_clocks"])
            self.assertIsNone(row.intervals[0].minimum_drift_ns)

    def test_large_gap_ends_prior_calibration(self):
        row = generator([(100, (100, 100)), (201, (203, 203)), (301, (303, 303))])
        self.assertEqual(statuses(row), ["unobserved_gap", "consistent"])
        self.assertIsNone(row.intervals[0].minimum_drift_ns)
        self.assertFalse(row.full_run_consistent)

    def test_no_extrapolation_at_either_end_or_from_an_empty_trace(self):
        for samples, expected in (
            ([], "missing_calibration"),
            ([(100, (100, 100))], "missing_calibration"),
            ([(100, (100, 101)), (200, (200, 201)), (300, (300, 301))], "unobserved_start"),
            ([(100, (99, 100)), (200, (199, 200)), (300, (299, 300))], "unobserved_end"),
        ):
            with self.subTest(samples=samples):
                row = generator(samples)
                self.assertFalse(row.full_run_consistent)
                self.assertEqual(row.limitations, (expected,))
                self.assertEqual(len(row.intervals), max(0, len(samples) - 1))

    def test_total_input_bound_includes_every_generator(self):
        with self.assertRaises(ValueError):
            assess({"a": [(1, None)], "b": [(1, None)] * MAX_SAMPLES})

    def test_rejects_invalid_config_and_malformed_samples(self):
        for options in ({"max_gap_ns": 0}, {"max_uncertainty_ns": -1},
                        {"max_drift_ppm": True}, {"run_ns": (30, 30)},
                        {"run_ns": (2, 1)}, {"run_ns": (1.0, 2)}):
            with self.subTest(options=options), self.assertRaises(ValueError):
                generator([], **options)
        for traces in ({}, {" ": []}, {"g": "bad"}, {"g": [(1,)]},
                       {"g": [(True, None)]}, {"g": [(1, (0, -1))]},
                       {"g": [(1, (0, 1.0))]}, {"g": [(1, (2, 3, 4))]},
                       {"g": [(1 << 128, None)]}, {"g": [(1, (None, False))]}):
            with self.subTest(traces=traces), self.assertRaises(ValueError):
                assess(traces)
