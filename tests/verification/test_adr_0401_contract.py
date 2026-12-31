"""Regression checks for the T12 harness decision and handoff."""
import json
import re
import runpy
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ADR = (ROOT / "docs/adr/0401-test-harness.md").read_text()
WORKSTREAM = (ROOT / "docs/workstreams/T12.md").read_text()
HANDOFF = WORKSTREAM.split("### ADR 0401", 1)[1].split("\n### ", 1)[0]


class TestHarnessDecision(unittest.TestCase):
    def test_t12_handoff_preserves_single_row_qualification_and_adr(self):
        heading = "### Offline single-row qualification"
        self.assertEqual(WORKSTREAM.count(heading), 1)
        section = WORKSTREAM.split(heading, 1)[1].split("\n### ", 1)[0]
        self.assertIn("scripts.verification.t12_row_audit", section)
        self.assertIn("test_t12_verification_evidence_contract", section)
        self.assertIn("DEPENDENCY_UNAVAILABLE", section)
        self.assertIn("[ADR 0401](../adr/0401-test-harness.md)", HANDOFF)
        self.assertNotIn("<<<<<<<", WORKSTREAM)
        self.assertNotIn(">>>>>>>", WORKSTREAM)

    def test_t12_handoff_preserves_snapshot_fixture_and_adr(self):
        snapshot_heading = "### Offline snapshot observation fixture (GB-T12.03.02.T1)"
        self.assertEqual(WORKSTREAM.count(snapshot_heading), 1)
        snapshot = WORKSTREAM.split(snapshot_heading, 1)[1].split("\n### ", 1)[0]
        self.assertIn("`scripts/verification/t12_snapshot_observations.py`", snapshot)
        self.assertIn("-p test_t12_snapshot_observations.py", snapshot)
        self.assertIn("Real crash, database, backup, asset, Discord and VPS recovery remain unproven", snapshot)
        self.assertIn("[ADR 0401](../adr/0401-test-harness.md) (**proposed**", HANDOFF)

    def test_offline_process_workflow_preserves_fixture_class(self):
        lane = next(line for line in ADR.splitlines() if line.startswith("| 2. Unit"))
        self.assertIn("`offline-verification.yml`", lane)
        self.assertIn("path-filtered", lane)
        self.assertIn("`fake` (`fixture`) for the offline process workflow", lane)
        self.assertIn(
            "`run_offline_fixtures.py` runs both the process harness and worker-overlap suites with `python -O`",
            ADR,
        )
        self.assertIn("optimized Python process fixture suites", lane)
        handoff = " ".join(HANDOFF.split())
        self.assertIn("`offline-verification.yml` runs the optimized process harness as `fake` (`fixture`) evidence", handoff)
        self.assertIn("[delivery fixture](../verification/t12-delivery-fixture.md)", handoff)
        self.assertIn("[snapshot observation fixture](#offline-snapshot-observation-fixture-gb-t120302t1)", handoff)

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

    def test_adr_index_lists_all_numbered_records_once_in_order(self):
        adr_directory = ROOT / "docs/adr"
        expected = [
            (path.name[:4], path.name)
            for path in sorted(adr_directory.glob("[0-9][0-9][0-9][0-9]-*.md"))
        ]
        index = (adr_directory / "README.md").read_text()
        entries = re.findall(r"^\| `([0-9]{4})` \| \[[^\]]+\]\(([^)]+)\) \|", index, re.MULTILINE)
        self.assertEqual(entries, expected)

    def test_denials_allow_only_approved_redacted_audits(self):
        self.assertGreaterEqual(ADR.count("separately approved redacted denial audit"), 4)
        self.assertGreaterEqual(ADR.count("no acceptance audit"), 4)
        self.assertNotIn("zero durable or broadcast side effects", ADR)

    def test_browser_choice_credits_puppeteer_isolation_and_tracing(self):
        comparison = ADR.split("*Puppeteer", 1)[1].split("\n  - ", 1)[0]
        self.assertIn("https://pptr.dev/api/puppeteer.browser.createbrowsercontext", comparison)
        self.assertIn("https://pptr.dev/api/puppeteer.tracing", comparison)
        for term in ("isolated", "Chrome trace", "auto-retrying assertions", "Trace Viewer",
                     "@axe-core/playwright", "research-fixtures/canvas"):
            self.assertIn(term, comparison)

    def test_browser_evidence_and_qualification(self):
        self.assertIn("`ubuntu-22.04` fixture", ADR)
        self.assertIn("sandbox launch failed and network probes were skipped", ADR)
        self.assertIn("must pass a sandbox-enabled run before qualification", ADR)

    def test_browser_proxy_exercises_mapped_and_unmapped_routes(self):
        self.assertIn("mapped HTTP and WSS routes and safe failures for unmapped routes", ADR)
        self.assertIn("controlled local proxy for mapped HTTP/WSS and safe unmapped failures", ADR)
        self.assertIn("real Discord proxy verification remains in Lane 5", ADR)

    def test_browser_pr_gate_covers_workspace_dependencies_and_lane_inputs(self):
        lane = next(line for line in ADR.splitlines() if line.startswith("| 4. Browser"))
        trigger = lane.split("|")[3]
        for text in (trigger, " ".join(HANDOFF.split())):
            self.assertIn("tested apps", text)
            self.assertIn("direct or transitive workspace dependencies", text)
            self.assertIn("harness, build and lockfile inputs", text)
        self.assertIn("`packages/auth`-only change", ADR)

    def test_uncertain_commit_is_reconciled(self):
        self.assertIn("proven pre-commit rollback", ADR)
        self.assertIn("independently observe durable state and reconcile using the original operation identity, digest and preconditions", ADR)
        self.assertIn("never fabricate an ACK", ADR)

    def test_engine_preflight_allows_read_only_identification(self):
        self.assertIn("bounded read-only version and session identification queries", ADR)
        self.assertIn("`SqlFixtureError` (`preflight:blocked`)", ADR)
        self.assertIn("zero setup mutations or workload queries", ADR)

    def test_sql_lane_and_handoff_require_manifest_pins_and_socket_only_engines(self):
        schema_tool = runpy.run_path(str(ROOT / "database/verify_initial_schema.py"))
        sql = ADR.split("### 3. ", 1)[1].split("### 4. ", 1)[0]
        lane = next(line for line in ADR.splitlines() if line.startswith("| 3. Real database"))
        handoff = HANDOFF.split("- **Real database engines in CI**", 1)[1].split("\n- **", 1)[0]
        consumer = next(line for line in ADR.splitlines() if line.startswith("  - Branch `gb/ci-database-engines`"))
        for text in (sql, lane, handoff, consumer):
            text = " ".join(text.split())
            for version in schema_tool["CATALOG"]:
                self.assertIn(f"`{version}`", text)
            self.assertIn("accepted catalog manifests", text)
            self.assertIn("private Unix sockets", text)
            self.assertIn("TCP disabled (`skip_networking=1`)", text)
        self.assertNotIn("loopback", sql)

    def test_bot_ingress_exercises_the_production_verifier(self):
        discord = ADR.split("### 4. ", 1)[1].split("### 5. ", 1)[0]
        self.assertIn("actual bot HTTP ingress with the production verifier and local test keys", discord)
        self.assertIn("valid signed requests, invalid signatures (including changed raw body bytes), and replayed requests", discord)
        self.assertIn("before command translation", discord)
        self.assertIn("Simulated verifier outcomes are reserved for downstream policy and command tests", discord)
        self.assertNotIn("bot interaction signature/transport adapters", discord)
        self.assertIn("actual bot ingress with the production verifier", HANDOFF)

    def test_ci_typechecks_harness_and_typescript_suites(self):
        runner = ADR.split("### 1. ", 1)[1].split("### 2. ", 1)[0]
        self.assertIn("`npm run typecheck` covers the eight production workspace projects", runner)
        self.assertIn("harness implementation job (`#392`) must add a test-only TypeScript project", runner)
        self.assertIn("shared fakes in `tests/harness/` and TypeScript test suites outside the production projects", runner)
        self.assertIn("Declare each fake's conformance to its production port in TypeScript", runner)
        static_lane = next(line for line in ADR.splitlines() if line.startswith("| 1. Static"))
        self.assertIn("required test-only TypeScript check", static_lane)
        self.assertIn("require its test-only TypeScript check in CI", HANDOFF)

    def test_sql_runtime_privilege_evidence_requires_restricted_connection(self):
        sql = ADR.split("### 3. ", 1)[1].split("### 4. ", 1)[0]
        self.assertIn("schema and trusted test SQL fixture", sql)
        self.assertIn("`run.writer()` uses the fixture administrator account", sql)
        self.assertIn("A local or hosted run claiming runtime privilege coverage must use a separate application connection", sql)
        self.assertIn("restricted to the application runtime grants", sql)
        self.assertIn("distinct `SELECT`-only observer", sql)
        self.assertIn("require a separate restricted application connection", HANDOFF)

    def test_absent_sql_socket_and_offline_integration_report_distinct_errors(self):
        sql = ADR.split("### 3. ", 1)[1].split("### 4. ", 1)[0]
        handoff = " ".join(HANDOFF.split())
        self.assertIn('an absent socket raises `ValueError("socket")` before starting a SQL client', sql)
        self.assertNotIn("PrerequisiteUnavailable", sql)
        self.assertIn("`t12_fixture_harness.py` raises `PrerequisiteUnavailable`", ADR)
        self.assertIn('raises `ValueError("socket")` before starting a SQL client', handoff)
        self.assertIn("offline harness `integration` target raises `PrerequisiteUnavailable`", handoff)

    def test_build_jobs_run_separate_boundary_check(self):
        self.assertIn("Production build and bundling jobs must run that check", ADR)
        self.assertIn("standalone lint and build do not run it", ADR)
        self.assertIn("production build and bundle jobs must run that check", HANDOFF)

    def test_existing_ci_limits_and_follow_up_are_explicit(self):
        self.assertIn("docs-only changes do not trigger it", ADR)
        self.assertIn("engineering job has no explicit `timeout-minutes`", ADR)
        self.assertIn("checkout does not set `persist-credentials: false`", ADR)
        self.assertIn("Workflow implementation jobs own checkout hardening and any proposed trigger changes", ADR)

    def test_ci_concurrency_distinguishes_running_and_pending_runs(self):
        lanes = ADR.split("### 5. ", 1)[1].split("### 6. ", 1)[0]
        lanes = " ".join(lanes.split())
        self.assertNotIn("never auto-cancel", lanes)
        self.assertIn("protects `main` builds and roadmap audits already in progress", lanes)
        self.assertIn("one pending run per concurrency group", lanes)
        self.assertIn("a newer run in the same group can replace the pending run", lanes)

    def test_receipt_version_dispatch_follows_global_validation(self):
        evidence = ADR.split("### 6. ", 1)[1].split("### 7. ", 1)[0]
        self.assertNotIn("unsupported integer versions return", evidence)
        self.assertRegex(" ".join(evidence.split()), (
            r"Validate the entire JSON object against the global structural rules first\. "
            r"Return `INVALID_RECORD` for malformed input or a missing, non-integer or "
            r"out-of-range `version` .*?1 through 2,147,483,647.*?"
            r"For a globally valid object with an integer version from 2 through 2,147,483,647, "
            r"return `UNSUPPORTED_RECORD_VERSION` before applying V1 field rules"
        ))

    def test_hot_board_requires_sustained_new_writes_before_latency_can_qualify(self):
        load = ADR.split("### 7. ", 1)[1].split("## Contracts", 1)[0]
        self.assertIn("start all 100 scheduled new writes per second throughout the steady window", load)
        self.assertIn("90,000 starts in 900 seconds", load)
        self.assertIn("Any scheduled write dropped due to generator saturation fails the profile", load)
        self.assertIn("Planned fault injections count separately and cannot replace scheduled new writes", load)
        self.assertIn("In addition to delivering the workload, runs qualify only", load)
        handoff = " ".join(HANDOFF.split())
        self.assertIn("Generator drops disqualify the run", handoff)
        self.assertIn("count planned fault injections separately", handoff)

    def test_latency_samples_are_separate_from_arrivals(self):
        self.assertIn("sample count for each p95/p99", ADR)
        self.assertIn("offered, started and completed work", ADR)
        self.assertIn("timeout, loss, conflict, rejection and throttle counts", ADR)
        self.assertIn("Dropped arrivals and rejected operations without the relevant completion have no such latency sample", ADR)

    def test_peer_visibility_target_uses_the_hot_board_profile(self):
        matrix = json.loads((ROOT / "docs/research/t12-validation-matrix.json").read_text())
        baseline = next(profile for profile in matrix["load_profiles"] if profile["id"] == "baseline")
        rate = baseline["operations_per_editor_second"]
        viewers = baseline["viewers_per_board"]
        payload = baseline["operation_payload_bytes"]
        load = ADR.split("### 7. ", 1)[1].split("## Contracts", 1)[0]
        handoff = " ".join(HANDOFF.split())
        self.assertIn("`baseline` rate, viewer count and payload", load)
        self.assertIn(f"`{rate}` offered new writes per editor per second (`{25 * rate}` total)", load)
        self.assertIn(f"`{viewers}` concurrent read-only viewers", load)
        exclusions = "excludes envelope, TLS/proxy, compression, retransmissions, presence, assets and stored-log growth"
        self.assertIn(f"`{payload:,}` payload bytes per operation", load)
        self.assertIn(exclusions, load)
        self.assertIn("`p95 < 500 ms`", load)
        self.assertIn("Evaluate this target on the hot-board profile", load)
        self.assertIn(f"{25 * rate} offered writes/s and {viewers} read-only viewers", handoff)
        self.assertIn(f"`{payload:,}` payload bytes per operation", handoff)
        self.assertIn(exclusions, handoff)

    def test_peer_visibility_requires_each_eligible_delivery(self):
        load = ADR.split("### 7. ", 1)[1].split("## Contracts", 1)[0]
        self.assertIn("one candidate pair per distinct accepted edit and each other peer", load)
        self.assertIn("connected to the same guild, board and lineage with read access at acceptance", load)
        self.assertIn("independently verifies a read-authority denial ordered before release", load)
        self.assertIn("A subsequent disconnect or a missing projection leaves the expectation in place", load)
        self.assertIn("Count every remaining pair as one expected delivery", load)
        self.assertIn("expected, observed, missing, late and policy-suppressed deliveries separately from command arrivals", load)
        self.assertIn("first matching live accepted-state projection per expected pair", load)
        self.assertIn("per-run nearest-rank percentiles across those pairs", load)
        self.assertIn("Include slow samples beyond the latency targets in the percentiles", load)
        self.assertIn("predeclared observation deadline", load)
        self.assertIn("qualify only with at least one sample, zero missing deliveries and both percentile targets met", load)
        handoff = " ".join(HANDOFF.split())
        self.assertIn("one expected delivery per accepted edit and eligible peer", handoff)
        self.assertIn("zero missing deliveries", handoff)


if __name__ == "__main__":
    unittest.main()
