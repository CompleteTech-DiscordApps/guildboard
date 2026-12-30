"""Synthetic offline tests for the T11 alert configuration preflight."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_alert_readiness import guard_effects, preflight


VALID = {
    "enabled": True,
    "source_ref": "synthetic-source",
    "workload_ref": "synthetic-workload",
    "source_cohort_ref": "synthetic-cohort-a",
    "workload_cohort_ref": "synthetic-cohort-a",
    "source_approval_ref": "offline-reference-only",
    "workload_approval_ref": "offline-reference-only",
    "unit": "synthetic-count",
    "comparison": "gt",
    "threshold": 10,
    "window_seconds": 300,
    "min_samples": 20,
    "freshness_seconds": 600,
    "recovery": {
        "comparison": "lt",
        "threshold": 8,
        "window_seconds": 300,
        "min_samples": 20,
    },
    "routing_ref": "synthetic-route",
}


class AlertReadinessTests(unittest.TestCase):
    def test_valid_synthetic_configuration_is_structurally_complete(self):
        self.assertEqual(preflight(VALID), {"state": "complete", "diagnostics": []})
        effects = guard_effects(VALID, alert_open=True, integrity_escalation=True)
        self.assertIsNone(effects["candidate_verdict"])
        self.assertTrue(effects["alert_open"])
        self.assertTrue(effects["integrity_escalation"])

    def test_explicit_disablement_short_circuits_without_diagnostics(self):
        self.assertEqual(
            preflight({"enabled": False}), {"state": "disabled", "diagnostics": []}
        )

    def test_missing_values_are_incomplete_and_names_only(self):
        rule = {"enabled": True, "source_ref": "SECRET-SENTINEL"}
        result = preflight(rule)
        self.assertEqual(result["state"], "incomplete")
        self.assertEqual(result["diagnostics"], sorted(result["diagnostics"]))
        self.assertNotIn("SECRET-SENTINEL", repr(result))
        self.assertIn("workload_approval_ref", result["diagnostics"])

    def test_mixed_cohorts_are_contradictory(self):
        rule = deepcopy(VALID)
        rule["workload_cohort_ref"] = "synthetic-cohort-b"
        self.assertEqual(
            preflight(rule),
            {"state": "contradictory", "diagnostics": [
                "source_cohort_ref", "workload_cohort_ref"
            ]},
        )

    def test_inconsistent_threshold_and_recovery_direction_are_rejected(self):
        rule = deepcopy(VALID)
        rule["recovery"]["threshold"] = 12
        rule["recovery"]["comparison"] = "gt"
        result = preflight(rule)
        self.assertEqual(result["state"], "contradictory")
        self.assertEqual(result["diagnostics"], [
            "comparison", "recovery.comparison", "recovery.threshold", "threshold"
        ])

    def test_unusable_time_bounds_are_rejected(self):
        for key, value in (("window_seconds", 0), ("min_samples", -1),
                           ("freshness_seconds", 299)):
            with self.subTest(key=key):
                rule = deepcopy(VALID)
                rule[key] = value
                self.assertEqual(preflight(rule)["state"], "contradictory")
        rule = deepcopy(VALID)
        rule["recovery"]["window_seconds"] = 601
        self.assertIn("recovery.window_seconds", preflight(rule)["diagnostics"])

    def test_invalid_input_cannot_verdict_clear_or_suppress_integrity_escalation(self):
        rule = deepcopy(VALID)
        rule["freshness_seconds"] = 0
        result = guard_effects(rule, alert_open=True, integrity_escalation=True)
        self.assertEqual(result["preflight"]["state"], "contradictory")
        self.assertIsNone(result["candidate_verdict"])
        self.assertTrue(result["alert_open"])
        self.assertTrue(result["integrity_escalation"])

    def test_malformed_input_and_boolean_numbers_fail_closed(self):
        self.assertEqual(preflight(None), {"state": "incomplete", "diagnostics": ["rule"]})
        rule = deepcopy(VALID)
        rule["threshold"] = True
        self.assertIn("threshold", preflight(rule)["diagnostics"])
        rule["threshold"] = 10 ** 1000
        self.assertIn("threshold", preflight(rule)["diagnostics"])
        rule = deepcopy(VALID)
        rule["enabled"] = "yes"
        self.assertEqual(preflight(rule), {"state": "contradictory", "diagnostics": ["enabled"]})


if __name__ == "__main__":
    unittest.main()
