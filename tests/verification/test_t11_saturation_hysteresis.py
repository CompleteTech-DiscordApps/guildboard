import sys
import unittest
from fractions import Fraction
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_saturation_hysteresis import evaluate_t11_saturation_hysteresis_v1


HIGH = Fraction(4, 5)
LOW = Fraction(3, 5)


def sample(timestamp, usage, capacity=10):
    return {"timestamp_ms": timestamp, "usage": usage, "capacity": capacity}


class T11SaturationHysteresisTests(unittest.TestCase):
    def test_exact_threshold_equality_is_inclusive(self):
        result = evaluate_t11_saturation_hysteresis_v1(
            [sample(0, 8), sample(10, 6), sample(20, 5)], HIGH, LOW, 0, 0)
        self.assertEqual(result["immediate_transition_count"], 2)
        self.assertEqual(result["immediate_transitions"], [
            {"timestamp_ms": 0, "alert": True},
            {"timestamp_ms": 10, "alert": False},
        ])
        self.assertEqual(result["sustained_transitions"],
                         result["immediate_transitions"])

    def test_noisy_alternation_flaps_immediately_but_not_after_dwell(self):
        rows = [sample(0, 8), sample(2, 5), sample(4, 8), sample(6, 5),
                sample(8, 8), sample(10, 5)]
        result = evaluate_t11_saturation_hysteresis_v1(rows, HIGH, LOW, 5, 5)
        self.assertEqual(result["immediate_transition_count"], 6)
        self.assertEqual(result["sustained_transition_count"], 0)
        self.assertEqual(result["sustained_alert"], False)
        self.assertIsNone(result["trailing_incomplete_dwell"])

    def test_sustained_plateau_transitions_on_elapsed_time(self):
        rows = [sample(0, 8), sample(3, 9), sample(10, 9),
                sample(12, 5), sample(20, 5)]
        result = evaluate_t11_saturation_hysteresis_v1(rows, HIGH, LOW, 10, 8)
        self.assertEqual(result["sustained_transitions"], [
            {"timestamp_ms": 10, "alert": True},
            {"timestamp_ms": 20, "alert": False},
        ])

    def test_irregular_sampling_uses_elapsed_time_not_sample_count(self):
        result = evaluate_t11_saturation_hysteresis_v1(
            [sample(0, 8), sample(9, 8), sample(10, 8)], HIGH, LOW, 10, 1)
        self.assertEqual(result["sustained_transitions"],
                         [{"timestamp_ms": 10, "alert": True}])

    def test_denominator_changes_use_each_exact_pair(self):
        result = evaluate_t11_saturation_hysteresis_v1(
            [sample(0, 8, 10), sample(5, 16, 20), sample(10, 16, 20)],
            HIGH, LOW, 10, 10)
        self.assertEqual(result["sustained_transitions"],
                         [{"timestamp_ms": 10, "alert": True}])

    def test_unknown_gap_and_zero_capacity_break_dwell_without_clearing(self):
        rows = [sample(0, 9), sample(5, 9),
                {"timestamp_ms": 6, "gap": True}, sample(10, 9),
                sample(15, 9), sample(16, 9, 0), sample(25, 9),
                sample(30, 9), sample(35, 9)]
        result = evaluate_t11_saturation_hysteresis_v1(rows, HIGH, LOW, 10, 10)
        self.assertEqual(result["sustained_transition_count"], 1)
        self.assertEqual(result["sustained_transitions"],
                         [{"timestamp_ms": 35, "alert": True}])
        self.assertEqual(result["unknown_observations"], 2)
        self.assertEqual([x["reason"] for x in result["unknown_intervals"]],
                         ["explicit_gap", "invalid_denominator"])

    def test_unknown_data_does_not_clear_existing_alert(self):
        rows = [sample(0, 9), sample(10, 9), sample(11, 0, 0),
                {"timestamp_ms": 12, "gap": True}]
        result = evaluate_t11_saturation_hysteresis_v1(rows, HIGH, LOW, 10, 10)
        self.assertTrue(result["sustained_alert"])
        self.assertEqual(result["sustained_transition_count"], 1)

    def test_trailing_incomplete_windows_are_reported_without_transition(self):
        result = evaluate_t11_saturation_hysteresis_v1(
            [sample(100, 8), sample(103, 8)], HIGH, LOW, 10, 10)
        self.assertEqual(result["sustained_transition_count"], 0)
        self.assertEqual(result["trailing_incomplete_dwell"], {
            "target_alert": True, "started_ms": 100,
            "last_observed_ms": 103, "elapsed_ms": 3,
            "required_ms": 10, "remaining_ms": 7,
        })

    def test_input_validation_rejects_floats_and_bad_order(self):
        cases = [
            ([sample(0, 8)], 0.8, LOW, 1, 1),
            ([sample(0, 8)], HIGH, HIGH, 1, 1),
            ([sample(1, 8), sample(1, 9)], HIGH, LOW, 1, 1),
            ([{"timestamp_ms": 1, "gap": True, "usage": 1}], HIGH, LOW, 1, 1),
            ([sample(0, -1)], HIGH, LOW, 1, 1),
        ]
        for args in cases:
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    evaluate_t11_saturation_hysteresis_v1(*args)

    def test_stream_is_bounded(self):
        rows = [sample(i, 1) for i in range(100_001)]
        with self.assertRaises(ValueError):
            evaluate_t11_saturation_hysteresis_v1(rows, HIGH, LOW, 1, 1)


if __name__ == "__main__":
    unittest.main()
