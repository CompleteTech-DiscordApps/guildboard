"""Regression checks for the T12 harness decision and handoff."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ADR = (ROOT / "docs/adr/0401-test-harness.md").read_text()
HANDOFF = (ROOT / "docs/workstreams/T12.md").read_text().split("### ADR 0401", 1)[1]


class TestHarnessDecision(unittest.TestCase):
    def test_authority_constraints_distinguish_proposed_interaction_view(self):
        constraints = ADR.split("## Evidence", 1)[0]
        self.assertIn("Accepted [GB-T0.S1 system contract]", constraints)
        self.assertIn("direction for a controlled experiment", constraints)
        self.assertIn("and the [architecture interaction view]", constraints)
        self.assertIn("are proposed, pending independent architecture, security and consumer review and acceptance", constraints)
        self.assertNotIn("Accepted server-authority and interaction boundaries", constraints)

    def test_adr_is_indexed_in_same_change(self):
        index = (ROOT / "docs/adr/README.md").read_text()
        self.assertIn("| `0401` | [Test harness, CI lanes and evidence levels](0401-test-harness.md) | Proposed | [GB-T12.01.01 (#391)]", index)
        self.assertNotIn("ADR index job", ADR)
        self.assertNotIn("ADR index updates", ADR)
        self.assertNotIn("ADR index edit", HANDOFF)

    def test_denials_allow_only_approved_redacted_audits(self):
        self.assertGreaterEqual(ADR.count("separately approved redacted denial audit"), 4)
        self.assertGreaterEqual(ADR.count("no acceptance audit"), 4)
        self.assertNotIn("zero durable or broadcast side effects", ADR)

    def test_browser_evidence_and_qualification(self):
        self.assertIn("`ubuntu-22.04` fixture", ADR)
        self.assertIn("sandbox launch failed and network probes were skipped", ADR)
        self.assertIn("must pass a sandbox-enabled run before qualification", ADR)

    def test_browser_proxy_exercises_mapped_and_unmapped_routes(self):
        self.assertIn("mapped HTTP and WSS routes and safe failures for unmapped routes", ADR)
        self.assertIn("controlled local proxy for mapped HTTP/WSS and safe unmapped failures", ADR)
        self.assertIn("real Discord proxy verification remains in Lane 5", ADR)

    def test_uncertain_commit_is_reconciled(self):
        self.assertIn("proven pre-commit rollback", ADR)
        self.assertIn("independently observe durable state and reconcile using the original operation identity, digest and preconditions", ADR)
        self.assertIn("never fabricate an ACK", ADR)

    def test_engine_preflight_allows_read_only_identification(self):
        self.assertIn("bounded read-only version and session identification queries", ADR)
        self.assertIn("`SqlFixtureError` (`preflight:blocked`)", ADR)
        self.assertIn("zero setup mutations or workload queries", ADR)

    def test_build_jobs_run_separate_boundary_check(self):
        self.assertIn("Production build and bundling jobs must run that check", ADR)
        self.assertIn("standalone lint and build do not run it", ADR)
        self.assertIn("production build and bundle jobs must run that check", HANDOFF)

    def test_existing_ci_limits_and_follow_up_are_explicit(self):
        self.assertIn("docs-only changes do not trigger it", ADR)
        self.assertIn("engineering job has no explicit `timeout-minutes`", ADR)
        self.assertIn("checkout does not set `persist-credentials: false`", ADR)
        self.assertIn("Workflow implementation jobs own checkout hardening and any proposed trigger changes", ADR)

    def test_latency_samples_are_separate_from_arrivals(self):
        self.assertIn("sample count for each p95/p99", ADR)
        self.assertIn("offered, started and completed work", ADR)
        self.assertIn("timeout, loss, conflict, rejection and throttle counts", ADR)
        self.assertIn("Dropped arrivals and rejected operations without the relevant completion have no such latency sample", ADR)


if __name__ == "__main__":
    unittest.main()
