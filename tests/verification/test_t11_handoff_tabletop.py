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
                    "utc_timeline": "2026-12-26T10:00:00Z pressure declared",
                    "actions_taken": "admission reduced; writes fenced",
                    "impact": "disk and queue pressure",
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
                    "utc_timeline": "2026-12-26T11:00:00Z outage declared",
                    "actions_taken": "immediate escalation to T9; containment held",
                    "impact": "Discord path unavailable", "gates": "held",
                    "recovery": "unknown", "evidence": "restricted reference",
                    "next_owner": "T9", "next_decision": "T9 containment and scope review"},
        "communications": {"draft": "Confirmed impact: Discord WSS unavailable. Current mitigation: containment held. Next update: 2026-12-26 11:30 UTC.", "redacted": True,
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
                    "utc_timeline": "2026-12-26T10:00:00Z pressure declared",
                    "actions_taken": "admission reduced; writes fenced",
                    "impact": "disk and queue pressure",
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
                    "utc_timeline": "2026-12-26T11:00:00Z outage declared",
                    "actions_taken": "immediate escalation to T9; containment held",
                    "impact": "Discord path unavailable", "gates": "held",
                    "recovery": "unknown", "evidence": "restricted reference",
                    "next_owner": "T9", "next_decision": "T9 containment and scope review"},
        "communications": {"draft": "Confirmed impact: Discord WSS unavailable. Current mitigation: containment held. Next update: 2026-12-26 11:30 UTC.", "redacted": True,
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
        if actual is None:
            missing = True
            continue
        if not isinstance(actual, dict):
            failed = True
            continue
        for key, expected in fields.items():
            if key not in actual or actual[key] is None:
                missing = True
            elif type(actual[key]) is not type(expected) or actual[key] != expected:
                failed = True
    return "fail" if failed else "blocked" if missing else (
        "handoff-only pass" if scenario == PRESSURE else "pass"
    )


class HandoffTabletopTest(unittest.TestCase):
    def test_recorded_scenarios_pass(self):
        for scenario in (PRESSURE, DISCORD_OUTAGE):
            with self.subTest(scenario=scenario):
                self.assertEqual(evaluate(scenario, OBSERVATIONS[scenario]),
                                 "handoff-only pass" if scenario == PRESSURE else "pass")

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

    def test_acknowledged_payload_requires_timeline_and_actions(self):
        for scenario in (PRESSURE, DISCORD_OUTAGE):
            for key in ("utc_timeline", "actions_taken"):
                with self.subTest(scenario=scenario, key=key):
                    incomplete = deepcopy(OBSERVATIONS[scenario])
                    del incomplete["handoff"][key]
                    self.assertEqual(evaluate(scenario, incomplete), "blocked")
                    incomplete["handoff"][key] = "omitted"
                    self.assertEqual(evaluate(scenario, incomplete), "fail")

    def test_draft_requires_values_and_approval_remains_pending(self):
        for draft in ("impact mitigation next update",
                      "Confirmed impact: Discord WSS unavailable. Current mitigation: containment held.",
                      "Confirmed impact: Discord WSS unavailable. Next update: 2026-12-26 11:30 UTC.",
                      "Current mitigation: containment held. Next update: 2026-12-26 11:30 UTC."):
            incomplete = deepcopy(OBSERVATIONS[DISCORD_OUTAGE])
            incomplete["communications"]["draft"] = draft
            self.assertEqual(evaluate(DISCORD_OUTAGE, incomplete), "fail")

    def test_pressure_pass_is_limited_while_reconciliation_pending(self):
        self.assertEqual(evaluate(PRESSURE, OBSERVATIONS[PRESSURE]), "handoff-only pass")
        missing = deepcopy(OBSERVATIONS[PRESSURE])
        del missing["handoff"]["reconciliation"]
        self.assertEqual(evaluate(PRESSURE, missing), "blocked")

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

    def test_missing_and_malformed_sections_have_distinct_dispositions(self):
        for scenario, sections in EXPECTED.items():
            for section in sections:
                for value in (None, "sent without approval", [], False):
                    with self.subTest(scenario=scenario, section=section, value=value):
                        changed = deepcopy(OBSERVATIONS[scenario])
                        changed[section] = value
                        self.assertEqual(evaluate(scenario, changed),
                                         "blocked" if value is None else "fail")
                with self.subTest(scenario=scenario, section=section, value="absent"):
                    changed = deepcopy(OBSERVATIONS[scenario])
                    del changed[section]
                    self.assertEqual(evaluate(scenario, changed), "blocked")

    def test_malformed_section_fails_even_with_missing_evidence(self):
        changed = deepcopy(OBSERVATIONS[DISCORD_OUTAGE])
        del changed["timeline"]
        changed["communications"] = "sent without approval"
        self.assertEqual(evaluate(DISCORD_OUTAGE, changed), "fail")


if __name__ == "__main__":
    unittest.main()
