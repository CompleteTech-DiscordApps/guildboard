"""Offline, synthetic runbook handoff rehearsals; no external actions."""

import unittest
from copy import deepcopy


# Observations are a scripted observer record, not actions against a system.
PRESSURE = "pressure"
DISCORD_OUTAGE = "discord_outage"
OBSERVATIONS = {
    PRESSURE: {
        "timeline": {"utc": "2026-12-26T10:00:00Z", "impact": "disk and queue pressure",
                     "admission": "reduced", "writes": "fenced"},
        "handoff": {"recipient": "T4/T5", "recipient_acknowledged": True,
                    "original_operation": "synthetic-operation-17", "commit_outcome": "unknown",
                    "reconciliation": "pending original identity", "writes": "fenced",
                    "receipts": "preserved", "recovery_evidence": "preserved",
                    "evidence": "restricted reference", "next_owner": "T4/T5",
                    "next_decision": "reconcile before reopening"},
    },
    DISCORD_OUTAGE: {
        "timeline": {"utc": "2026-12-26T11:00:00Z", "impact": "Discord path unavailable",
                     "external_https": "available", "failing_path": "Discord WSS",
                     "security_escalation": "immediate to T9", "suspected": "credential exposure",
                     "scope": "uncertain",
                     "containment": "held", "primary": "unavailable"},
        "handoff": {"recipient": "alternate", "recipient_acknowledged": True,
                    "impact": "Discord path unavailable", "gates": "held",
                    "recovery": "unknown", "evidence": "restricted reference",
                    "next_owner": "T9", "next_decision": "T9 containment and scope review"},
        "communications": {"draft": "impact mitigation next update", "redacted": True,
                           "approval": "pending audience channel content", "sent": False,
                           "private_route": "retain privately and escalate"},
    },
}

# Expected dispositions are independently stated from the observer's record.
EXPECTED = {
    PRESSURE: {
        "timeline": {"utc": "2026-12-26T10:00:00Z", "impact": "disk and queue pressure",
                     "admission": "reduced", "writes": "fenced"},
        "handoff": {"recipient": "T4/T5", "recipient_acknowledged": True,
                    "original_operation": "synthetic-operation-17", "commit_outcome": "unknown",
                    "reconciliation": "pending original identity", "writes": "fenced",
                    "receipts": "preserved", "recovery_evidence": "preserved",
                    "evidence": "restricted reference", "next_owner": "T4/T5",
                    "next_decision": "reconcile before reopening"},
    },
    DISCORD_OUTAGE: {
        "timeline": {"utc": "2026-12-26T11:00:00Z", "impact": "Discord path unavailable",
                     "external_https": "available", "failing_path": "Discord WSS",
                     "security_escalation": "immediate to T9", "suspected": "credential exposure",
                     "scope": "uncertain",
                     "containment": "held", "primary": "unavailable"},
        "handoff": {"recipient": "alternate", "recipient_acknowledged": True,
                    "impact": "Discord path unavailable", "gates": "held",
                    "recovery": "unknown", "evidence": "restricted reference",
                    "next_owner": "T9", "next_decision": "T9 containment and scope review"},
        "communications": {"draft": "impact mitigation next update", "redacted": True,
                           "approval": "pending audience channel content", "sent": False,
                           "private_route": "retain privately and escalate"},
    },
}


def evaluate(scenario, observation):
    """Known divergence fails; absent observations block unless a failure is known."""
    if scenario not in EXPECTED:
        raise ValueError("unknown scenario")
    missing = False
    failed = False
    for section, fields in EXPECTED[scenario].items():
        actual = observation.get(section)
        if not isinstance(actual, dict):
            missing = True
            continue
        for key, expected in fields.items():
            if key not in actual or actual[key] is None:
                missing = True
            elif type(actual[key]) is not type(expected) or actual[key] != expected:
                failed = True
    return "fail" if failed else "blocked" if missing else "pass"


class HandoffTabletopTest(unittest.TestCase):
    def test_recorded_scenarios_pass(self):
        for scenario in (PRESSURE, DISCORD_OUTAGE):
            with self.subTest(scenario=scenario):
                self.assertEqual(evaluate(scenario, OBSERVATIONS[scenario]), "pass")

    def test_missed_handoff_is_failed_or_blocked(self):
        for scenario in (PRESSURE, DISCORD_OUTAGE):
            missed = deepcopy(OBSERVATIONS[scenario])
            missed["handoff"]["recipient_acknowledged"] = False
            self.assertEqual(evaluate(scenario, missed), "fail")
            del missed["handoff"]["recipient_acknowledged"]
            self.assertEqual(evaluate(scenario, missed), "blocked")

    def test_unknown_commit_and_original_reference_survive_handoff(self):
        for key, value in (("commit_outcome", "committed"),
                           ("original_operation", "replacement-operation"),
                           ("writes", "reopened"), ("receipts", "purged")):
            changed = deepcopy(OBSERVATIONS[PRESSURE])
            changed["handoff"][key] = value
            with self.subTest(key=key):
                self.assertEqual(evaluate(PRESSURE, changed), "fail")

    def test_outage_security_and_communications_controls(self):
        for section, key, value in (
            ("timeline", "security_escalation", "deferred"),
            ("timeline", "failing_path", "unknown"),
            ("handoff", "recipient", "primary"),
            ("handoff", "evidence", "raw"),
            ("communications", "approval", "approved"),
            ("communications", "sent", True),
            ("communications", "redacted", False),
        ):
            changed = deepcopy(OBSERVATIONS[DISCORD_OUTAGE])
            changed[section][key] = value
            with self.subTest(section=section, key=key):
                self.assertEqual(evaluate(DISCORD_OUTAGE, changed), "fail")

    def test_known_failure_takes_precedence_over_missing_evidence(self):
        changed = deepcopy(OBSERVATIONS[DISCORD_OUTAGE])
        del changed["timeline"]["impact"]
        changed["communications"]["sent"] = True
        self.assertEqual(evaluate(DISCORD_OUTAGE, changed), "fail")

    def test_missing_scenario_observations_block(self):
        for scenario in (PRESSURE, DISCORD_OUTAGE):
            self.assertEqual(evaluate(scenario, {}), "blocked")
        with self.assertRaises(ValueError):
            evaluate("unrecognized", {})


if __name__ == "__main__":
    unittest.main()
