from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_database_health import evaluate_t11_database_health_v1


def reading(at_ms, value, restart=False):
    return {"at_ms": at_ms, "value": value, "restart": restart}


class T11DatabaseHealthTests(unittest.TestCase):
    def test_time_before_first_reading_is_unobserved(self):
        result = evaluate_t11_database_health_v1(0, 30, [reading(10, 1)], 10)
        self.assertEqual(result["durations_ms"], {"healthy": 10, "unhealthy": 0, "unobserved": 20})
        self.assertEqual(result["spans"], (
            {"start_ms": 0, "end_ms": 10, "state": "unobserved"},
            {"start_ms": 10, "end_ms": 20, "state": "healthy"},
            {"start_ms": 20, "end_ms": 30, "state": "unobserved"},
        ))

    def test_valid_carry_in_and_boundary_expiry(self):
        result = evaluate_t11_database_health_v1(10, 25, [reading(5, 0)], 10)
        self.assertEqual(result["durations_ms"], {"healthy": 0, "unhealthy": 5, "unobserved": 10})
        self.assertEqual(result["longest_unhealthy_ms"], 5)

    def test_restart_without_new_reading_invalidates_carry_in(self):
        result = evaluate_t11_database_health_v1(
            0, 30, [reading(0, 0), reading(10, None, restart=True), reading(20, 1)], 30
        )
        self.assertEqual(result["durations_ms"], {"healthy": 10, "unhealthy": 10, "unobserved": 10})

    def test_restart_with_new_reading_restarts_freshness(self):
        result = evaluate_t11_database_health_v1(
            0, 30, [reading(0, 0), reading(10, 1, restart=True)], 15
        )
        self.assertEqual(result["durations_ms"], {"healthy": 15, "unhealthy": 10, "unobserved": 5})

    def test_conflicting_same_time_values_are_unknown_until_recovery(self):
        result = evaluate_t11_database_health_v1(
            0, 30, [reading(0, 1), reading(10, 1), reading(10, 0), reading(20, 0)], 30
        )
        self.assertEqual(result["durations_ms"], {"healthy": 10, "unhealthy": 10, "unobserved": 10})
        self.assertEqual(result["longest_unhealthy_ms"], 10)

    def test_longest_unhealthy_does_not_bridge_unknown_gap(self):
        result = evaluate_t11_database_health_v1(
            0, 30, [reading(0, 0), reading(10, None, restart=True), reading(20, 0)], 10
        )
        self.assertEqual(result["durations_ms"]["unhealthy"], 20)
        self.assertEqual(result["longest_unhealthy_ms"], 10)

    def test_shuffled_input_is_deterministic(self):
        values = [reading(20, 0), reading(0, 1), reading(10, 1)]
        forward = evaluate_t11_database_health_v1(0, 30, values, 20)
        reverse = evaluate_t11_database_health_v1(0, 30, list(reversed(values)), 20)
        self.assertEqual(forward, reverse)

    def test_only_numeric_zero_and_one_are_accepted(self):
        for value in (True, False, 2, -1, 1.5, "1"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                evaluate_t11_database_health_v1(0, 10, [reading(0, value)], 10)
        for value in (0, 1, 0.0, 1.0):
            with self.subTest(value=value):
                result = evaluate_t11_database_health_v1(0, 10, [reading(0, value)], 10)
                self.assertEqual(result["durations_ms"]["healthy"], 10 if value == 1 else 0)

    def test_rejects_bad_interval_freshness_and_unbounded_input(self):
        for args in (
            (10, 10, [], 1),
            (0, 31 * 24 * 60 * 60 * 1_000 + 1, [], 1),
            (0, 10, [], True),
            (0, 10, [reading(0, 1)], 0),
            (0, 10, [reading(10, 1)], 1),
        ):
            with self.subTest(args=args), self.assertRaises(ValueError):
                evaluate_t11_database_health_v1(*args)
        with self.assertRaises(ValueError):
            evaluate_t11_database_health_v1(0, 10, [reading(0, 1)] * 10_001, 1)

    def test_restart_marker_requires_explicit_restart(self):
        with self.assertRaises(ValueError):
            evaluate_t11_database_health_v1(0, 10, [reading(0, None)], 10)

    def test_output_never_contains_input_identifiers(self):
        supplied = reading(0, 1)
        supplied["database_id"] = "private-db-name"
        with self.assertRaises(ValueError):
            evaluate_t11_database_health_v1(0, 10, [supplied], 10)
        result = evaluate_t11_database_health_v1(0, 10, [reading(0, 1)], 10)
        self.assertNotIn("database_id", repr(result))
        self.assertNotIn("private-db-name", repr(result))


if __name__ == "__main__":
    unittest.main()
