"""Offline decision checks for the synthetic T11 recovery key tabletop."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/runbooks/recovery-key-tabletop.md"

ORDER = (
    "**Generation.",
    "**Authority.",
    "**Key outcome.",
    "**Custodian wait.",
    "**Isolation.",
    "**Readable artifacts.",
)

BASE = {
    "generation": "eligible",
    "authority": "separate_scoped_current",
    "key_outcome": "verified_bound",
    "destination_isolation": "verified_isolated",
    "artifact_readability": "readable",
    "custodian": "available",
    "wait_documented": False,
}


def evaluate(observation):
    """Return the furthest tabletop observation permitted by T11 ordering."""
    if observation.get("generation") != "eligible":
        return "hold_generation"
    if observation.get("authority") != "separate_scoped_current":
        return "hold_authority"

    key_outcome = observation.get("key_outcome")
    custodian = observation.get("custodian")
    if custodian not in ("available", "unavailable"):
        return "hold_custodian_state"
    if custodian == "unavailable":
        if not observation.get("wait_documented"):
            return "hold_custodian_wait"
        if key_outcome != "verified_bound":
            return "hold_key_access"
    elif key_outcome != "verified_bound":
        return "hold_key_access"

    if observation.get("destination_isolation") != "verified_isolated":
        return "hold_destination"
    if observation.get("artifact_readability") != "readable":
        return "hold_artifacts"
    return "artifacts_readable_tabletop_only"


def scenario(**changes):
    value = dict(BASE)
    value.update(changes)
    return value


def rto_clock_running(service_verified=False):
    """The clock ends only at verified service, which this exercise never reaches."""
    return not service_verified


class RecoveryKeyTabletopTest(unittest.TestCase):
    def test_decision_table_scenarios(self):
        cases = {
            "normal": (scenario(), "artifacts_readable_tabletop_only"),
            "denied": (scenario(key_outcome="denied"), "hold_key_access"),
            "obsolete": (scenario(key_outcome="obsolete_reference"), "hold_key_access"),
            "custodian_unavailable": (
                scenario(custodian="unavailable", wait_documented=False,
                         key_outcome="pending"),
                "hold_custodian_wait",
            ),
            "wait_recovered": (
                scenario(custodian="unavailable", wait_documented=True),
                "artifacts_readable_tabletop_only",
            ),
        }
        for name, (observations, expected) in cases.items():
            with self.subTest(case=name):
                self.assertEqual(evaluate(observations), expected)

    def test_ordered_gates_fail_closed_and_do_not_reach_artifacts(self):
        failures = [
            ("generation", "missing", "hold_generation"),
            ("generation", "unverified", "hold_generation"),
            ("generation", "wrong_lineage", "hold_generation"),
            ("generation", "outside_pre_fault_range", "hold_generation"),
            ("authority", "denied", "hold_authority"),
            ("authority", "same_as_serving", "hold_authority"),
            ("authority", "unscoped", "hold_authority"),
            ("authority", "stale", "hold_authority"),
            ("key_outcome", "obsolete_reference", "hold_key_access"),
            ("key_outcome", "unverified", "hold_key_access"),
            ("key_outcome", "verified_but_unbound", "hold_key_access"),
            ("destination_isolation", "unverified", "hold_destination"),
            ("destination_isolation", "production_route_present", "hold_destination"),
            ("artifact_readability", "unreadable", "hold_artifacts"),
        ]
        for field, value, expected in failures:
            with self.subTest(field=field, value=value):
                observation = scenario(**{field: value})
                self.assertEqual(evaluate(observation), expected)
                # Only the final successful decision permits a readability result.
                self.assertNotEqual(evaluate(observation), "artifacts_readable_tabletop_only")

    def test_wait_is_observable_and_never_pauses_the_rto_clock(self):
        waiting = scenario(custodian="unavailable", wait_documented=False,
                           key_outcome="pending")
        recovered = scenario(custodian="unavailable", wait_documented=True)
        self.assertEqual(evaluate(waiting), "hold_custodian_wait")
        self.assertEqual(evaluate(recovered), "artifacts_readable_tabletop_only")
        # A documented custodian wait is elapsed RTO time, not a pause.
        self.assertTrue(rto_clock_running())
        self.assertFalse(rto_clock_running(service_verified=True))

    def test_no_scenario_claims_restore_or_service_cutover(self):
        for observations in (
            scenario(),
            scenario(authority="denied"),
            scenario(key_outcome="obsolete_reference"),
            scenario(custodian="unavailable", wait_documented=True),
        ):
            self.assertNotIn("restore", evaluate(observations))
            self.assertNotIn("cutover", evaluate(observations))

    def test_runbook_has_all_synthetic_cases_and_required_stage_order(self):
        content = DOCUMENT.read_text()
        required_cases = {
            "normal": ("pass the tabletop's ordered preflight gates", "restoration and serving blocked"),
            "denied": ("record denial", "no artifact open and zero destination writes"),
            "obsolete": ("treat key access as unavailable", "hold"),
            "custodian_unavailable": ("record the wait", "clock running", "hold"),
            "wait_recovered": ("re-evaluate authority, isolation and artifact gates in order",
                               "only key-access hold clears"),
        }
        # Compare each worked row with the decision properties exercised above.
        rows = {
            match.group(1): match.group(2).lower()
            for match in re.finditer(r"(?m)^\|\s*`([a-z_]+)`\s*\|(.+)$", content)
        }
        self.assertTrue(set(required_cases) <= set(rows),
                        f"missing case rows: {sorted(set(required_cases) - set(rows))}")
        for name, phrases in required_cases.items():
            for phrase in phrases:
                with self.subTest(case=name, phrase=phrase):
                    self.assertIn(phrase, rows[name])

        positions = [content.find(stage) for stage in ORDER]
        self.assertTrue(all(position >= 0 for position in positions),
                        "runbook must name each ordered gate")
        self.assertEqual(positions, sorted(positions),
                         "generation, authority, key, isolation and readability order changed")

        self.assertEqual(evaluate(scenario(custodian="unknown")), "hold_custodian_state")

        for token in ("RTO", "wait", "blocked", "fictional", "synthetic"):
            with self.subTest(token=token):
                self.assertIn(token.lower(), content.lower())


if __name__ == "__main__":
    unittest.main()
