"""Offline decision checks for the stale-readiness rehearsal."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
RUNBOOK = ROOT / "docs/runbooks/operator-stale-readiness.md"
SHUTDOWN_TEST = ROOT / "tests/engineering/t11-graceful-shutdown.test.mjs"
PROBE_TEST = ROOT / "tests/verification/test_t11_probe_steps.py"


def classify(evidence):
    """Return only distinctions supported by fresh, attributable evidence."""
    stale_route = (
        evidence.get("route_fresh") is True
        and evidence.get("route_targets_current") is False
        and evidence.get("local_admission_known") is True
    )
    blocked_drain = (
        evidence.get("invocation_known") is True
        and evidence.get("pending_or_failed_work") is True
        and evidence.get("receipts_reconciled") is False
    )
    if stale_route and blocked_drain:
        return "both"
    if stale_route:
        return "stale routing"
    if blocked_drain:
        return "blocked drain"
    return "unresolved"


def hold_restoration(evidence):
    required_true = (
        "route_fresh",
        "route_targets_current",
        "local_admission_known",
        "invocation_known",
        "receipts_reconciled",
        "admission_agrees",
        "work_reconciled",
        "probe_current_complete",
        "telemetry_current_complete",
        "peer_observed_independently",
        "independent_observation",
    )
    return (
        any(evidence.get(key) is not True for key in required_true)
        or evidence.get("pending_or_failed_work") is not False
    )


class OperatorStaleReadinessTests(unittest.TestCase):
    def setUp(self):
        self.doc = RUNBOOK.read_text(encoding="utf-8")

    def test_cited_repository_sources_exist(self):
        links = re.findall(r"\]\((\.\./[^)#]+(?:#[^)]+)?|\.\./\.\./[^)#]+(?:#[^)]+)?)\)", self.doc)
        self.assertGreaterEqual(len(links), 4)
        for link in links:
            with self.subTest(link=link):
                target = link.split("#", 1)[0]
                self.assertTrue((RUNBOOK.parent / target).is_file(), link)

    def test_cited_shutdown_and_probe_sources_expose_the_claimed_cases(self):
        shutdown = SHUTDOWN_TEST.read_text(encoding="utf-8")
        probe = PROBE_TEST.read_text(encoding="utf-8")
        self.assertIn("assert.equal(coordinator.isAcceptingWork(), false)", shutdown)
        self.assertIn("{ admitted: false }", shutdown)
        self.assertIn("pendingOperations: 1", shutdown)
        self.assertIn("test_mismatched_minute_attempt_is_not_eligible_evidence", probe)
        self.assertIn("test_retry_observations_do_not_fill_an_earlier_attempt", probe)
        self.assertIn("test_success_reports_stage_elapsed_times_and_maintenance_does_not_waive_failures", probe)

    def test_stale_route_blocked_drain_and_both_are_distinguishable(self):
        stale = {
            "route_fresh": True,
            "route_targets_current": False,
            "local_admission_known": True,
        }
        blocked = {
            "invocation_known": True,
            "pending_or_failed_work": True,
            "receipts_reconciled": False,
        }
        self.assertEqual(classify(stale), "stale routing")
        self.assertEqual(classify(blocked), "blocked drain")
        self.assertEqual(classify(stale | blocked), "both")

    def test_unknown_or_stale_evidence_does_not_pass_as_success(self):
        misleading_success = {
            "route_fresh": False,
            "route_targets_current": True,
            "local_admission_known": False,
            "invocation_known": True,
            "pending_or_failed_work": False,
            "receipts_reconciled": True,
            "admission_agrees": True,
            "work_reconciled": True,
            "probe_current_complete": True,
            "telemetry_current_complete": True,
            "peer_observed_independently": True,
            "independent_observation": True,
            "upstream_ready": True,
        }
        self.assertEqual(classify(misleading_success), "unresolved")
        self.assertTrue(hold_restoration(misleading_success))

    def test_each_missing_recovery_prerequisite_keeps_restoration_held(self):
        settled = {
            "route_fresh": True,
            "route_targets_current": True,
            "local_admission_known": True,
            "invocation_known": True,
            "pending_or_failed_work": False,
            "receipts_reconciled": True,
            "admission_agrees": True,
            "work_reconciled": True,
            "probe_current_complete": True,
            "telemetry_current_complete": True,
            "peer_observed_independently": True,
            "independent_observation": True,
        }
        self.assertFalse(hold_restoration(settled))
        for missing in (
            "route_fresh",
            "route_targets_current",
            "local_admission_known",
            "invocation_known",
            "receipts_reconciled",
            "admission_agrees",
            "work_reconciled",
            "probe_current_complete",
            "telemetry_current_complete",
            "peer_observed_independently",
            "independent_observation",
        ):
            with self.subTest(missing=missing):
                case = settled | {missing: False}
                self.assertTrue(hold_restoration(case))

        for unresolved in ("route_targets_current", "receipts_reconciled"):
            with self.subTest(unresolved=unresolved):
                self.assertTrue(hold_restoration(settled | {unresolved: None}))

        with self.subTest(unresolved="pending_or_failed_work"):
            self.assertTrue(hold_restoration(settled | {"pending_or_failed_work": True}))


if __name__ == "__main__":
    unittest.main()
