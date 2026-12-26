"""Check the written rollout procedure. These tests do not exercise a deployment."""

from pathlib import Path
import re
import unittest


ADR_DIR = Path(__file__).resolve().parents[2] / "docs" / "adr"
ADR = (ADR_DIR / "0402-deployment.md").read_text(encoding="utf-8")


def decision(number):
    return re.search(rf"^### D{number}\. .*?\n(.*?)(?=^#|\Z)", ADR, re.M | re.S)[1]


def table_row(section, label):
    match = re.search(rf"^\| {re.escape(label)} \| (.+) \|$", section, re.M)
    return match[1] if match else ""


def rollout_steps():
    return re.findall(r"^\d+\. \*\*(.*?)\*\* (.+)$", decision(6), re.M)


class DeploymentAdrTests(unittest.TestCase):
    def test_recovery_fences_before_actions_and_requires_completion_evidence(self):
        rollout = decision(6)
        self.assertRegex(
            rollout,
            r"[Ff]ence candidate admission.*existing WebSockets.*before .*rerout.*shut",
        )
        for outcome in ("KEEP_PREVIOUS", "ROLL_BACK_BINARY", "HOLD_FOR_RECOVERY"):
            with self.subTest(outcome=outcome):
                self.assertIn(
                    "Fence candidate admission first", table_row(rollout, f"`{outcome}`")
                )
        self.assertRegex(
            table_row(rollout, "`HOLD_FOR_RECOVERY`"), r"first release.*verify.*empty"
        )
        self.assertRegex(
            rollout,
            r"Before recording (?:recovery or isolation) complete, verify.*route.*quiescence.*inventory",
        )
        self.assertRegex(
            rollout, r"original receipts.*commit-unknown.*identity, digest and preconditions"
        )

    def test_promotion_and_rollback_switch_and_verify_the_bundle_and_api(self):
        rollout = decision(6)
        edge = decision(7)
        steps = dict(rollout_steps())
        self.assertRegex(
            steps.get("Switch the route.", ""), r"static root and API upstream together"
        )
        self.assertRegex(steps.get("Verify serving paths.", ""), r"served bundle and API")
        rollback = table_row(rollout, "`ROLL_BACK_BINARY`")
        self.assertRegex(rollback, r"static root and API upstream together")
        for outcome in ("ROLL_BACK_BINARY", "KEEP_PREVIOUS"):
            with self.subTest(outcome=outcome):
                self.assertIn("served bundle and API", table_row(rollout, f"`{outcome}`"))
        self.assertRegex(
            table_row(edge, "Served bundle"), r"public HTTPS.*shell.*versioned .*assets.*bytes"
        )
        self.assertRegex(table_row(edge, "Served API"), r"same API upstream.*readiness.*digest")

    def test_cached_shells_load_uncached_versioned_assets_across_route_changes(self):
        artifacts = decision(5)
        edge = decision(7)
        steps = dict(rollout_steps())
        self.assertIn("`/activity-assets/<bundle-id>/`", artifacts)
        self.assertRegex(artifacts, r"manifest.*public.*lazy chunks")
        self.assertRegex(artifacts, r"retain.*last possible serving.*shell.*rollback window")
        self.assertRegex(
            edge, r"every nonempty application route.*public bundle store.*without fallback"
        )
        self.assertRegex(edge, r"empty application route.*versioned public bundle paths")
        self.assertRegex(
            steps["Switch the route."], r"[Pp]ublish.*before.*replac"
        )
        self.assertRegex(
            steps["Open candidate admission."], r"[Cc]heck.*retained bundle assets.*before.*reopen"
        )
        for outcome in ("KEEP_PREVIOUS", "ROLL_BACK_BINARY"):
            with self.subTest(outcome=outcome):
                self.assertIn(
                    "retained bundle assets", table_row(decision(6), f"`{outcome}`")
                )
        self.assertRegex(
            table_row(edge, "Retained bundle assets"),
            r"public HTTPS.*fresh.*bypass.*lazy chunk.*response bytes.*manifest",
        )
        self.assertRegex(
            table_row(
                ADR, "Another promotion follows rollback while a candidate shell is still supported"
            ),
            r"candidate's public namespace.*same bytes.*neither slot.*"
            r"unknown namespaces and private asset paths cannot be served",
        )
        for direction, shell in (("promotion", "previous"), ("rollback", "candidate")):
            with self.subTest(direction=direction):
                self.assertRegex(
                    table_row(ADR, f"Cached {shell} shell across {direction}"),
                    rf"load.*{shell} shell before.*{direction}.*"
                    rf"without fetching.*lazy chunk.*After {direction}.*fresh.*hash",
                )

    def test_restored_route_passes_scoped_probe_before_general_admission(self):
        rollout = decision(6)
        self.assertRegex(
            rollout,
            r"\*\*Scoped admission probe\.\*\*.*general admission.*closed.*"
            r"protected control path.*short-lived permit.*route generation.*invocation.*"
            r"synthetic principals, board and test actions.*normal authentication, tenant and policy",
        )
        self.assertRegex(
            table_row(decision(7), "Scoped admission probe"),
            r"public HTTPS and WSS.*authorized rejoin.*denied action.*"
            r"no durable or broadcast side effects.*state.*receipt",
        )
        for outcome in ("KEEP_PREVIOUS", "ROLL_BACK_BINARY"):
            with self.subTest(outcome=outcome):
                self.assertRegex(
                    table_row(rollout, f"`{outcome}`"),
                    r"scoped admission probe.*before reopening general admission",
                )
        self.assertRegex(
            rollout, r"probe.*fails.*revoke.*keep general admission closed.*recovery pending"
        )
        self.assertRegex(
            table_row(ADR, "Restored route upgrades WSS but authorized rejoin fails"),
            r"KEEP_PREVIOUS.*ROLL_BACK_BINARY.*101.*rejoin.*fenced.*pending.*denied action.*integrity",
        )
        self.assertRegex(
            dict(rollout_steps())["Open candidate admission."],
            r"scoped admission probe.*before.*reopen",
        )
        self.assertRegex(
            decision(4), r"scoped admission probe.*before.*explicitly reopen"
        )

    def test_first_release_prepares_probe_inputs_with_general_admission_closed(self):
        rollout = decision(6)
        self.assertRegex(
            rollout,
            r"\*\*Canary preparation\.\*\*.*general admission closed.*"
            r"normal T1.*tenant policy.*approved synthetic",
        )
        self.assertRegex(
            rollout,
            r"(?m)^On first release.*authorized tenant setup and board creation.*"
            r"expected canonical state.*before submitting.*committed receipt.*before the probe",
        )
        self.assertRegex(
            dict(rollout_steps())["Open candidate admission."],
            r"[Pp]repare.*canary.*[Rr]un the scoped admission probe.*before.*reopen",
        )
        self.assertRegex(
            table_row(decision(7), "Scoped admission probe"),
            r"independently recorded.*expected state and receipt evidence",
        )
        self.assertRegex(
            table_row(ADR, "First release starts with an empty application database"),
            r"admission closed.*T1.*create.*synthetic board.*record.*receipt.*"
            r"before.*probe.*[Ii]nterrupt.*before saving the receipt",
        )

    def test_scoped_probe_proves_a_fresh_authorized_edit_on_the_selected_route(self):
        rollout = decision(6)
        self.assertRegex(
            table_row(decision(7), "Scoped admission probe"),
            r"each published address family.*pre-existing committed receipt.*"
            r"fresh authorized edit.*selected public WSS route.*"
            r"committed receipt.*read back.*independently recorded expected state",
        )
        self.assertRegex(
            rollout,
            r"Before submitting.*durably record.*scoped operation identity.*"
            r"expected canonical state.*prior protected evidence",
        )
        self.assertRegex(
            rollout,
            r"On interruption, reconcile.*original scoped identity.*"
            r"new.*binding.*requires a fresh edit",
        )
        self.assertRegex(
            table_row(ADR, "Authorized edit fails after historical reads and denial pass"),
            r"promotion.*rollback.*rejoin.*denial.*baseline.*[Ff]ail.*edit.*"
            r"general admission.*closed.*pending",
        )
        self.assertRegex(
            table_row(ADR, "Probe edit commits but its acknowledgment is lost"),
            r"admission closed.*committed receipt.*expected readback.*fresh edit.*before reopening",
        )

    def test_lost_ack_fixtures_distinguish_commit_from_delivery(self):
        for label in (
            "Probe edit commits but its acknowledgment is lost",
            "First release starts with an empty application database",
        ):
            with self.subTest(label=label):
                row = table_row(ADR, label)
                self.assertRegex(row, r"original scoped identity.*lost-acknowledgment check")
                self.assertNotIn("no duplicate operation, revision or broadcast", row)

        self.assertRegex(
            ADR,
            r"(?m)^\*\*Lost-acknowledgment check\.\*\* .*one committed operation, "
            r"one revision, one receipt and one logical outbox event.*"
            r"after broadcast.*before recording delivery.*"
            r"redelivery of the same event.*recipient authorization on every release.*"
            r"client applies each scoped \(lineage, revision\) pair once",
        )

    def test_probe_after_session_secret_rotation_uses_fresh_login_and_existing_baseline(self):
        self.assertRegex(
            decision(4),
            r"admission stays closed.*fresh T1 session.*scoped admission probe.*before.*reopen",
        )
        self.assertRegex(
            decision(6),
            r"(?m)^On an established target.*existing.*baseline.*missing or mismatched.*keep.*closed",
        )
        self.assertRegex(
            table_row(ADR, "Session-secret rotation invalidates the canary session"),
            r"old session.*denied.*fresh T1 session.*existing.*receipt.*before reopening",
        )

    def test_service_early_exits_reach_the_explicit_start_limit(self):
        profile = re.search(r"```ini\n(.*?)\n```", decision(11), re.S)[1]
        sections = re.split(r"^\[(\w+)\]\n", profile, flags=re.M)
        by_name = dict(zip(sections[1::2], sections[2::2]))
        unit = dict(line.split("=", 1) for line in by_name["Unit"].strip().splitlines())
        service = dict(
            line.split("=", 1) for line in by_name["Service"].strip().splitlines()
        )
        self.assertEqual(service["Restart"], "on-failure")
        self.assertIn("StartLimitIntervalSec", unit)
        self.assertIn("StartLimitBurst", unit)
        interval = int(unit["StartLimitIntervalSec"])
        burst = int(unit["StartLimitBurst"])
        delay = int(service["RestartSec"])
        self.assertGreaterEqual(burst, 2)
        self.assertGreater(delay, 0)
        with self.subTest(exit_after_seconds=0):
            self.assertGreater(interval, burst * delay)
        with self.subTest(exit_after_seconds=1):
            self.assertGreater(interval, burst * (delay + 1))
        self.assertRegex(
            decision(11), r"rate-limit diagnostic.*remains failed.*no further automatic restart"
        )
        self.assertRegex(
            table_row(ADR, "Serving unit repeatedly exits early"),
            r"staging.*nonzero.*rate-limit refusal.*failed unit state.*no automatic restart.*limit interval",
        )

    def test_previous_slot_cannot_serve_during_candidate_admission(self):
        steps = rollout_steps()
        titles = [title for title, _ in steps]
        self.assertIn("Fence the previous slot.", titles)
        self.assertIn("Open candidate admission.", titles)
        self.assertLess(
            titles.index("Fence the previous slot."), titles.index("Open candidate admission.")
        )
        by_title = dict(steps)
        self.assertRegex(
            by_title["Fence the previous slot."], r"existing WebSockets.*drain.*quiescen"
        )
        self.assertRegex(by_title["Open candidate admission."], r"only after.*quiescen")
        self.assertRegex(decision(6), r"protocol and asset compatibility.*rollback window")

    def test_migration_account_can_backfill_and_verify_existing_rows(self):
        account = "`guildboard-migrate`"
        role = table_row(decision(3), account)
        self.assertRegex(
            role, r"DDL.*journal.*migration-specific reads and bounded updates.*affected tables"
        )
        self.assertIn("T5 migration fence", role)
        self.assertRegex(
            decision(11), r"User=guildboard-migrate.*SupplementaryGroups=guildboard-db"
        )
        phase = dict(rollout_steps())["Expand and verify the schema."]
        self.assertIn(f"as {account} under the durable T5 migration fence", phase)

    def test_interrupted_backfill_exercises_migration_grants(self):
        fixture = table_row(ADR, "Backfill is interrupted while a previous-slot writer is active")
        self.assertRegex(
            fixture, r"existing rows.*backfill, verification and retry as `guildboard-migrate`"
        )
        self.assertRegex(fixture, r"unrelated table.*denied.*unchanged")

    def test_each_migration_phase_guards_live_writes_and_rechecks_after_interruption(self):
        steps = dict(rollout_steps())
        migration = steps["Expand and verify the schema."]
        self.assertRegex(
            migration,
            r"Before each phase.*running readers and writers.*both versions' invariants.*backfill progress",
        )
        self.assertRegex(
            migration, r"[Ff]ence and drain.*before running the phase.*work accounting"
        )
        self.assertRegex(
            decision(6),
            r"(?m)^After a migration interruption.*[Ff]ence.*actual effects.*repeat the phase gate",
        )
        self.assertRegex(steps["Fence the previous slot."], r"verify read/write.*compatibility")
        self.assertRegex(
            table_row(ADR, "Backfill is interrupted while a previous-slot writer is active"),
            r"already backfilled.*both representations.*progress.*without divergence"
            r".*fenced and drained before.*phase starts.*retry",
        )

    def test_separate_migration_writers_resume_before_promotion_or_recovery_completes(self):
        rollout = decision(6)
        steps = dict(rollout_steps())
        self.assertRegex(
            steps["Expand and verify the schema."],
            r"[Rr]ecord.*each affected path.*prior admission.*before fencing",
        )
        self.assertRegex(
            rollout,
            r"\*\*Resume separately fenced paths\.\*\*.*selected schema.*running invocation.*"
            r"current credentials.*readiness.*before resuming",
        )
        self.assertRegex(
            steps["Verify serving paths."], r"separately fenced paths.*before.*[Rr]ecord success"
        )
        for outcome in ("VERIFY_CANDIDATE", "KEEP_PREVIOUS", "ROLL_BACK_BINARY"):
            with self.subTest(outcome=outcome):
                self.assertRegex(
                    table_row(rollout, f"`{outcome}`"),
                    r"(?:step[s]? 8–9|separately fenced paths).*before recording",
                )
        self.assertRegex(
            table_row(ADR, "A separate bot or background writer is fenced for backfill"),
            r"promotion.*rollback.*incompatible.*invocation.*pending.*"
            r"current.*readiness.*authorized.*before completion",
        )

    def test_loaded_route_is_readable_without_a_live_upstream(self):
        route = table_row(decision(7), "Loaded edge route")
        self.assertRegex(route, r"protected Unix socket.*Nginx.*without contacting.*upstream")
        self.assertRegex(route, r"generation.*slot.*digest.*verified empty")
        reconcile = table_row(decision(6), "`RECONCILE_ROUTE`")
        self.assertIn("loaded edge route", reconcile)
        self.assertIn("even when a slot is down", reconcile)

    def test_renewal_holds_rollout_lock_and_defers_pending_include(self):
        self.assertRegex(decision(6), r"Every Nginx reload.*same rollout lock")
        self.assertRegex(
            decision(6), r"fresh activation ID.*every reload.*route generation itself stays the same"
        )
        self.assertRegex(
            decision(9), r"acquires the rollout lock.*unresolved switch intent.*defers.*without reloading"
        )
        self.assertRegex(
            table_row(ADR, "Renewal after an interrupted switch wrote the pending include"),
            r"hook defers.*loaded route.*unchanged.*retry",
        )
        self.assertIn(
            "rollout cannot write a new include",
            table_row(ADR, "Renewal has signaled Nginx but only the old activation ID is visible"),
        )

    def test_unresolved_reload_can_recover_even_after_master_rejects_it(self):
        rollout = decision(6)
        self.assertRegex(
            rollout, r"(?m)^\d+\. Under the rollout lock.*record durable.*fence affected admission"
        )
        self.assertRegex(
            rollout,
            r"(?m)^\d+\. Stop Nginx.*Verify.*systemd cgroup is empty.*listeners are closed"
            r".*before.*edit",
        )
        self.assertRegex(
            rollout,
            r"(?m)^\d+\. Restore.*last verified.*fresh activation ID.*nginx -t.*readback",
        )
        self.assertRegex(
            rollout, r"(?m)^\d+\. Keep the parent intent open.*serving.*recovery checks"
        )
        self.assertRegex(
            table_row(ADR, "Nginx master rejects the new configuration after signal delivery"),
            r"old activation ID.*fenced stop.*cgroup.*restore.*fresh activation.*recovery.*raw error",
        )

    def test_edge_activations_and_recovery_pin_verified_tls_files(self):
        rollout = decision(6)
        tls = decision(9)
        self.assertRegex(
            rollout,
            r"every reload.*bind.*immutable TLS version.*last verified effective edge configuration.*"
            r"same pinned TLS files",
        )
        self.assertRegex(
            rollout, r"(?m)^\d+\. Restore.*pinned TLS version.*fresh activation ID.*readback"
        )
        self.assertRegex(
            tls,
            r"\*\*Versioned TLS files\.\*\*.*Certbot.*input only.*certificate, chain and key.*"
            r"[Vv]erify.*atomically publish.*immutable",
        )
        self.assertRegex(tls, r"No effective or saved Nginx configuration.*Certbot's live or archive paths")
        self.assertRegex(tls, r"compare the complete installed archive version.*changed chain")
        self.assertRegex(
            tls, r"Retain.*versions.*loaded.*draining workers.*pending.*last verified"
        )
        self.assertRegex(
            table_row(ADR, "Certbot renews during promotion or fenced recovery"),
            r"live paths.*hook.*promotion.*recovery.*pinned.*guarded.*new version",
        )

    def test_standalone_renewal_recovery_restores_prior_admission(self):
        rollout = decision(6)
        tls = decision(9)
        self.assertRegex(
            rollout, r"(?m)^\d+\. Under the rollout lock.*standalone.*prior admission state.*before fencing"
        )
        self.assertRegex(
            tls,
            r"\*\*Standalone renewal recovery\.\*\*.*verified route and TLS.*"
            r"prior admission.*open.*running invocation.*current credentials.*scoped admission probe.*"
            r"reopen.*admitting readiness.*public HTTPS and WSS.*before resolving",
        )
        self.assertRegex(tls, r"previously closed.*stays closed")
        self.assertRegex(tls, r"serving check fails.*close admission again.*intent pending")
        self.assertRegex(
            table_row(ADR, "Standalone renewal reload is rejected after signaling"),
            r"no switch or application restart.*previously open.*fresh scoped probe.*"
            r"reopen.*public HTTPS and WSS.*intent pending",
        )

    def test_serving_slot_rotation_reopens_only_after_restart_checks(self):
        secrets = decision(4)
        restart = re.findall(r"^\d+\. (.+)$", secrets, re.M)
        self.assertEqual(len(restart), 5)
        for step, required in zip(
            restart,
            (
                r"Take the rollout lock.*reconcile.*[Rr]ecord durable restart intent",
                r"Close admission.*existing WebSockets.*drain.*quiescence.*work accounting",
                r"atomically rename.*[Rr]estart the serving slot with admission closed",
                r"current credentials.*prepared readiness.*loaded route.*explicitly reopen",
                r"public HTTPS and WSS.*each published address family.*before resolving",
            ),
        ):
            self.assertRegex(step, required)
        self.assertRegex(secrets, r"close admission again.*intent pending")
        self.assertRegex(secrets, r"unplanned restart.*same reopening checks")
        self.assertRegex(
            table_row(ADR, "Serving slot restarts during secret rotation"),
            r"prepared readiness.*admission closed.*explicit reopening.*HTTPS and WSS",
        )

    def test_all_admission_paths_require_current_credentials_for_this_invocation(self):
        secrets = decision(4)
        rollout = decision(6)
        self.assertRegex(secrets, r"current root-only source files.*systemd credential snapshot")
        self.assertRegex(secrets, r"validated and loaded.*same invocation.*admission")
        self.assertRegex(rollout, r"every admission opening.*D4.*current credentials")
        for outcome in ("KEEP_PREVIOUS", "ROLL_BACK_BINARY"):
            with self.subTest(outcome=outcome):
                self.assertRegex(
                    table_row(rollout, f"`{outcome}`"),
                    r"verify current credentials.*(?:allow previous admission|reopening)",
                )
        self.assertRegex(
            table_row(ADR, "Warm previous slot holds stale credentials"),
            r"stays fenced.*[Rr]estart.*verify current credentials.*before reopening",
        )

    def test_renewal_reconciles_served_leaf_even_without_a_hook_marker(self):
        renewal = decision(9)
        self.assertRegex(renewal, r"periodic reconciliation.*independently of.*deploy hook")
        self.assertRegex(renewal, r"no marker.*skips renewal")
        self.assertRegex(renewal, r"installed leaf.*served leaf.*each published address.*address family")
        self.assertRegex(renewal, r"mismatch.*record.*pending.*guarded reload")
        self.assertRegex(
            renewal, r"Clear the obligation only after.*installed leaf.*chain and expiry"
        )
        self.assertRegex(
            table_row(ADR, "Certbot installs a certificate but the hook never records a marker"),
            r"even when Certbot skips renewal.*guarded reload.*all published addresses",
        )

    def test_first_tls_activation_bootstraps_an_empty_edge_before_promotion(self):
        tls = decision(9)
        self.assertIn("**First issuance and HTTPS activation.**", tls)
        bootstrap = tls.split("**First issuance and HTTPS activation.**", 1)[1]
        bootstrap = bootstrap.split("**Renewal and reconciliation.**", 1)[0]
        steps = re.findall(r"^\d+\. (.+)$", bootstrap, re.M)
        self.assertEqual(len(steps), 5)
        for step, required in zip(
            steps,
            (
                r"rollout lock.*durable bootstrap intent.*admission closed.*approved.*published addresses",
                r"HTTP-only.*challenge path for approved.*Verify.*empty application route.*every published address",
                r"Certbot.*certonly.*webroot.*Verify.*name.*chain",
                r"authorizes the first HTTPS activation.*empty application route.*fresh activation ID.*nginx -t",
                r"every published address.*hostname.*chain.*expiry.*empty application route.*before.*promotion",
            ),
        ):
            self.assertRegex(step, required)
        self.assertRegex(
            dict(rollout_steps())["Check prerequisites."],
            r"first release.*completed D9 bootstrap.*empty HTTPS",
        )
        self.assertRegex(
            table_row(ADR, "Fresh host has no certificate or HTTPS listener"),
            r"HTTP-only.*unapproved.*first HTTPS activation.*all published addresses.*before.*promotion"
            r".*failure.*pending.*admission closed",
        )

    def test_expired_served_certificate_can_be_replaced_during_fenced_restart(self):
        renewal = decision(9)
        self.assertRegex(
            decision(4),
            r"prepared readiness.*loaded route.*Check TLS under D9.*admission stays closed"
            r".*explicitly reopen",
        )
        self.assertRegex(
            renewal, r"presented leaf fingerprint.*verification fails.*expired"
        )
        self.assertRegex(
            renewal,
            r"rollout lock.*confirm the loaded generation and activation.*D7 probe.*on-disk route"
            r".*[Dd]efer.*activation is unresolved.*unconfirmed or mismatched",
        )
        self.assertRegex(
            renewal,
            r"pending switch or restart also defers a standalone reload.*hand off.*D4 restart reconciliation",
        )
        self.assertRegex(
            renewal,
            r"pending restart intent authorizes a route-preserving TLS reload with admission closed"
            r".*generation, slot and release recorded in the restart intent.*[Dd]efer.*unresolved switch",
        )
        self.assertRegex(
            renewal, r"fresh activation ID.*same application route generation.*nginx -t"
        )
        self.assertRegex(
            renewal,
            r"loaded activation and route.*served leaf and chain match the pinned version.*"
            r"chain and expiry on every published endpoint",
        )
        self.assertRegex(
            table_row(ADR, "Expired served leaf with a valid installed replacement and pending restart intent"),
            r"rollout lock.*admission closed.*unchanged route.*fresh activation.*all published addresses"
            r".*restart intent.*public HTTPS and WSS.*admitting readiness"
            r".*WSS fails.*close admission again.*restart intent pending",
        )
        self.assertRegex(
            table_row(ADR, "TLS activation during restart reconciliation is unsafe or unverified"),
            r"Defer the reload.*switch or activation.*route.*old activation ID"
            r".*admission closed.*restart intent pending",
        )

    def test_switch_recovery_can_activate_tls_after_reconciling_the_route(self):
        self.assertRegex(
            decision(6),
            r"serving-path verification.*D9.*verify the loaded route required by the recorded"
            r" switch or recovery action"
            r".*resolve any pending route configuration and activation.*switch intent open",
        )
        self.assertRegex(
            decision(4), r"restart interrupts a pending switch.*existing switch intent.*D6 path for TLS"
        )
        self.assertRegex(
            table_row(ADR, "Expired served leaf after the switch route is reconciled"),
            r"guarded reload.*confirmed route.*recovery checks.*before resolving the switch intent",
        )

    def test_tls_key_permissions_protect_files_but_workers_inherit_loaded_key(self):
        security = decision(9).split("**Security.**", 1)[1]
        self.assertRegex(security, r"[Rr]oot-only permissions.*key files.*workers.*opening those files directly")
        self.assertRegex(security, r"master loads the key.*before forking.*inherit the loaded key in memory")
        self.assertIn("A compromised TLS worker can expose that key", security)

    def test_http_host_is_checked_separately_from_tls_sni(self):
        network = decision(8)
        self.assertRegex(network, r"default HTTP server.*both ports.*reject")
        self.assertRegex(network, r"require an explicit approved HTTP authority.*including after TLS")
        self.assertRegex(network, r"redirects and ACME challenges only for approved hosts")
        self.assertRegex(
            table_row(decision(7), "External synthetic"),
            r"port 80.*port 443 after a successful TLS handshake with approved SNI",
        )
        self.assertRegex(
            table_row(ADR, "Approved TLS SNI with an unapproved HTTP Host"),
            r"HTTP request is rejected.*no redirect, challenge, static file or proxy response",
        )

    def test_nginx_failure_diagnostics_follow_the_t11_allowlist(self):
        network = decision(8)
        self.assertRegex(network, r"T11 Telemetry v1.*both access and error logging")
        self.assertRegex(network, r"access records.*fixed fields.*classified outcomes")
        self.assertRegex(network, r"error_log /dev/null;.*main.*server.*location")
        self.assertRegex(network, r"prevent raw diagnostics.*stderr.*journal.*export")
        self.assertRegex(
            table_row(ADR, "Upstream failure with synthetic private identifiers in the request"),
            r"path and query.*absent.*access and error logs.*journal.*exports",
        )

    def test_backup_can_read_renamed_final_files_but_not_quarantine(self):
        layout = decision(3)
        for directory, access in (
            ("assets/", r"guildboard-assets.*0750"),
            ("assets/quarantine/", r"guildboard-api:guildboard-api.*0700"),
            ("assets/final/", r"guildboard-api:guildboard-assets.*2750"),
        ):
            with self.subTest(directory=directory):
                self.assertRegex(table_row(layout, f"`/var/lib/guildboard/{directory}`"), access)
        self.assertRegex(layout, r"`guildboard-assets`.*`0640`.*before.*rename")
        self.assertRegex(decision(11), r"SupplementaryGroups=guildboard-db guildboard-assets")
        self.assertRegex(
            table_row(ADR, "Asset finalized by rename under `UMask=0077`"),
            r"backup identity.*traverse.*read.*Quarantine traversal and reads are denied",
        )

    def test_promotion_requires_authorized_build_evidence_beyond_a_checksum(self):
        proof = decision(10)
        self.assertRegex(
            proof, r"protected promotion record.*exact reviewed commit.*authorized release build"
        )
        self.assertRegex(proof, r"verifies.*repository, workflow, run and artifact identities")
        self.assertRegex(proof, r"[Ff]ork.*ineligible")
        self.assertRegex(proof, r"compromise of an authorized build.*signing or attestation")
        self.assertIn(
            "Refused", table_row(ADR, "Matching digest from a fork or wrong commit or build")
        )

    def test_staging_and_config_gates_precede_installation(self):
        steps = rollout_steps()
        self.assertEqual(
            [title for title, _ in steps[:3]],
            ["Check prerequisites.", "Stage and validate.", "Install the release."],
        )
        self.assertRegex(
            steps[0][1], r"approved staging.*exact candidate digest.*before.*unpacking"
        )
        self.assertRegex(steps[1][1], r"disposable tree.*[Vv]alidate configuration.*remove.*staged")
        self.assertRegex(decision(5), r"Only after.*configuration validation.*rename")
        for label in ("Missing or mismatched staging receipt", "Invalid candidate configuration"):
            with self.subTest(label=label):
                self.assertIn("release store unchanged", table_row(ADR, label))

    def test_production_rehearses_the_verified_replacement_pair_before_changes(self):
        steps = dict(rollout_steps())
        preflight = steps["Check prerequisites."]
        self.assertRegex(
            preflight,
            r"read-only.*verify the loaded route.*approved staging.*exact candidate digest.*"
            r"verified serving digest.*migration, switch, rollback and retained-asset evidence.*"
            r"before copying.*installing.*fencing.*migrating",
        )
        self.assertRegex(
            preflight, r"first release requires a staging pass.*exact candidate.*empty.*route"
        )
        self.assertRegex(
            steps["Stage and validate."],
            r"record the verified pair and staging receipt.*rollout intent before staging",
        )
        self.assertRegex(
            decision(6),
            r"Before resuming.*recheck.*staging receipt.*loaded previous digest.*original replacement pair",
        )
        self.assertRegex(
            steps["Fence the previous slot."],
            r"recheck.*staging receipt.*fresh loaded route.*candidate digest.*"
            r"both directions of the retained bundle check.*before fencing",
        )
        self.assertRegex(
            table_row(ADR, "Missing or mismatched staging receipt"),
            r"A to C.*serves B.*before copying.*unpacking.*release store unchanged.*"
            r"admission.*database unchanged",
        )

    def test_new_proposed_adr_is_in_main_index(self):
        index = (ADR_DIR / "README.md").read_text(encoding="utf-8")
        self.assertRegex(
            table_row(index, "`0402`"), r"\(0402-deployment\.md\).*Proposed.*GB-T10\.S1"
        )

    def test_adr_index_rows_share_one_markdown_table(self):
        index = (ADR_DIR / "README.md").read_text(encoding="utf-8")
        lines = index.split("## ADR index", 1)[1].splitlines()
        header = lines.index("| Number | Title | Status | Issue |")
        last = max(i for i, line in enumerate(lines) if re.match(r"^\| `[0-9]{4}`", line))
        for line in lines[header + 1 : last + 1]:
            self.assertTrue(line.startswith("|"), f"Interrupted ADR table at {line!r}")

    def test_adr_index_lists_each_numbered_file_in_order(self):
        index = (ADR_DIR / "README.md").read_text(encoding="utf-8")
        rows = re.findall(r"^\| `([0-9]{4})` \| \[[^\]\n]+\]\(([^)\n]+)\) \|", index, re.M)
        filenames = sorted(path.name for path in ADR_DIR.glob("[0-9][0-9][0-9][0-9]-*.md"))
        self.assertEqual(rows, [(name[:4], name) for name in filenames])
