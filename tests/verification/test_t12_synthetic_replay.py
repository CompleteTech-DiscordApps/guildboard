"""Exercise the issue #413 replay with synthetic inputs and an offline CLI."""

import hashlib
import json
import os
import socket
import subprocess
import sys
import unittest
from dataclasses import FrozenInstanceError
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from scripts.verification.t12_synthetic_replay import ReplayConfig, capture


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "verification" / "t12_synthetic_replay.py"


class SyntheticReplayTests(unittest.TestCase):
    def assert_capture(self, evidence, state, diagnostic):
        self.assertEqual(evidence["issue"], 413)
        self.assertIs(type(evidence["version"]), int)
        self.assertEqual(evidence["version"], 1)
        self.assertEqual(evidence["evidenceClass"], "fixture")
        self.assertEqual(evidence["executionState"], state)
        self.assertEqual(evidence["diagnostic"], diagnostic)
        self.assertEqual(
            evidence["externalAcceptance"],
            {"accessibility": "pending", "load": "pending", "vps": "pending"},
        )
        environment = evidence["environment"]
        self.assertEqual(set(environment), {"python", "system", "machine"})
        for value in environment.values():
            self.assertIsInstance(value, str)
        self.assertTrue(environment["python"])
        self.assertTrue(environment["system"])
        self.assertTrue(evidence["limitations"])
        executed_at = datetime.fromisoformat(evidence["executedAt"].replace("Z", "+00:00"))
        self.assertEqual(executed_at.utcoffset(), timedelta(0))
        self.assertEqual(json.loads(json.dumps(evidence, allow_nan=False)), evidence)
        canonical_observations = json.dumps(
            evidence["observations"], sort_keys=True, ensure_ascii=True, separators=(",", ":")
        ).encode("ascii")
        self.assertEqual(
            evidence["observationsSha256"], hashlib.sha256(canonical_observations).hexdigest()
        )

    def test_default_configuration_is_frozen(self):
        config = ReplayConfig()
        self.assertEqual(config.operation_limit, 3)
        self.assertIs(config.fixture_available, True)
        self.assertIs(config.interrupt_after_accessibility, False)
        with self.assertRaises(FrozenInstanceError):
            config.operation_limit = 4

    def test_nominal_capture_preserves_the_three_synthetic_traces(self):
        evidence = capture()
        self.assert_capture(evidence, "completed", None)
        observations = evidence["observations"]
        self.assertEqual(set(observations), {"accessibility", "load", "vps"})

        keyboard = observations["accessibility"]
        self.assertEqual(
            [(event["key"], event["focus"], event["announcement"]) for event in keyboard],
            [
                ("Tab", "open-dialog", "Open dialog button"),
                ("Enter", "close-dialog", "Close dialog button"),
                ("Escape", "open-dialog", "Open dialog button"),
            ],
        )

        load = observations["load"]
        self.assertEqual(load["operation_limit"], 3)
        self.assertEqual(load["resource_limit_units"], 6)
        self.assertEqual(load["accepted_operations"], 2)
        self.assertEqual(load["stop_reason"], "resource_limit")
        self.assertEqual(
            [(sample["resource_units"], sample["outcome"]) for sample in load["samples"]],
            [(2, "accepted"), (4, "accepted"), (7, "stopped")],
        )

        vps = observations["vps"]
        self.assertEqual(
            [event["event"] for event in vps],
            ["https-response", "wss-upgrade", "wss-idle", "wss-idle", "wss-reconnect"],
        )
        https, upgrade, before_idle_limit, after_idle_limit, reconnect = vps
        self.assertEqual([https["status"], upgrade["status"], reconnect["status"]], [200, 101, 101])
        self.assertEqual(
            (before_idle_limit["elapsed_ticks"], before_idle_limit["state"]), (59, "connected")
        )
        self.assertEqual(
            (after_idle_limit["elapsed_ticks"], after_idle_limit["state"]), (61, "closed")
        )

    def test_invalid_operation_limits_leave_observations_empty(self):
        for invalid in (-1, 0, 17, True, False, 1.0, "3", None):
            with self.subTest(operation_limit=invalid):
                evidence = capture(ReplayConfig(operation_limit=invalid))
                self.assert_capture(evidence, "invalid_configuration", "operation_limit")
                self.assertEqual(evidence["observations"], {})

    def test_invalid_boolean_controls_leave_observations_empty(self):
        for field in ("fixture_available", "interrupt_after_accessibility"):
            for invalid in ("", "false", 0, 1, 0.0, 1.0, None):
                with self.subTest(field=field, value=invalid):
                    evidence = capture(ReplayConfig(**{field: invalid}))
                    self.assert_capture(evidence, "invalid_configuration", field)
                    self.assertEqual(evidence["observations"], {})

    def test_invalid_configuration_takes_precedence_over_unavailable_fixture(self):
        cases = (
            (ReplayConfig(operation_limit=0, fixture_available=False), "operation_limit"),
            (
                ReplayConfig(fixture_available=False, interrupt_after_accessibility="false"),
                "interrupt_after_accessibility",
            ),
        )
        for config, field in cases:
            with self.subTest(field=field):
                evidence = capture(config)
                self.assert_capture(evidence, "invalid_configuration", field)
                self.assertEqual(evidence["observations"], {})

    def test_load_honors_the_smallest_and_largest_valid_operation_limits(self):
        for limit, accepted, reason in ((1, [2], "operation_limit"), (16, [2, 4], "resource_limit")):
            with self.subTest(operation_limit=limit):
                evidence = capture(ReplayConfig(operation_limit=limit))
                self.assert_capture(evidence, "completed", None)
                load = evidence["observations"]["load"]
                self.assertEqual(load["operation_limit"], limit)
                self.assertEqual(load["accepted_operations"], len(accepted))
                self.assertEqual(load["stop_reason"], reason)
                self.assertLessEqual(len(load["samples"]), len(accepted) + 1)
                self.assertEqual(
                    [
                        sample["resource_units"]
                        for sample in load["samples"]
                        if sample["outcome"] == "accepted"
                    ],
                    accepted,
                )

    def test_unavailable_fixture_leaves_observations_empty(self):
        evidence = capture(ReplayConfig(fixture_available=False))
        self.assert_capture(evidence, "prerequisite_unavailable", "synthetic_fixture")
        self.assertEqual(evidence["observations"], {})

    def test_interruption_keeps_only_finished_accessibility_observations(self):
        evidence = capture(ReplayConfig(interrupt_after_accessibility=True))
        self.assert_capture(evidence, "interrupted", "synthetic_interruption")
        self.assertEqual(
            evidence["observations"],
            {"accessibility": capture()["observations"]["accessibility"]},
        )

    def test_repeat_captures_retain_the_same_digest_and_independent_observations(self):
        first = capture()
        second = capture()
        self.assertEqual(first["observations"], second["observations"])
        self.assertEqual(first["observationsSha256"], second["observationsSha256"])
        first["observations"]["accessibility"][0]["focus"] = "changed-by-test"
        self.assertNotEqual(first["observations"], second["observations"])
        self.assertEqual(capture()["observations"], second["observations"])

    def test_capture_does_not_open_sockets_resolve_names_or_start_programs(self):
        with (
            patch.object(socket, "socket", side_effect=AssertionError("socket opened")) as open_socket,
            patch.object(socket, "getaddrinfo", side_effect=AssertionError("name resolved")) as lookup,
            patch.object(subprocess, "Popen", side_effect=AssertionError("program started")) as spawn,
        ):
            for config in (
                ReplayConfig(),
                ReplayConfig(operation_limit=0),
                ReplayConfig(fixture_available=False),
                ReplayConfig(interrupt_after_accessibility=True),
            ):
                capture(config)
            open_socket.assert_not_called()
            lookup.assert_not_called()
            spawn.assert_not_called()

    def test_cli_rejects_invalid_arguments_without_echoing_input_or_capturing(self):
        sentinel = "unexpected-sensitive-value"
        environment = {"SYSTEMROOT": os.environ["SYSTEMROOT"]} if sys.platform == "win32" else {}
        for args in (("--scenario", sentinel), ("--unknown", sentinel), ("--scen", "nominal")):
            with self.subTest(args=args):
                process = subprocess.run(
                    [sys.executable, "-B", str(SCRIPT), *args], cwd=ROOT,
                    env=environment, capture_output=True, encoding="utf-8", timeout=5, check=False,
                )
                self.assertEqual(process.returncode, 2)
                self.assertEqual(process.stdout, "")
                self.assertIn("invalid command arguments", process.stderr)
                self.assertNotIn(sentinel, process.stderr)

    def test_cli_emits_a_capture_for_each_scenario(self):
        cli_cases = (
            (None, 0, "completed", None, ReplayConfig()),
            ("nominal", 0, "completed", None, ReplayConfig()),
            ("invalid-configuration", 2, "invalid_configuration", "operation_limit",
             ReplayConfig(operation_limit=0)),
            ("prerequisite-unavailable", 3, "prerequisite_unavailable", "synthetic_fixture",
             ReplayConfig(fixture_available=False)),
            ("interrupted", 130, "interrupted", "synthetic_interruption",
             ReplayConfig(interrupt_after_accessibility=True)),
        )
        environment = {"SYSTEMROOT": os.environ["SYSTEMROOT"]} if sys.platform == "win32" else {}
        for scenario, exit_code, state, diagnostic, config in cli_cases:
            with self.subTest(scenario=scenario):
                args = [sys.executable, "-B", str(SCRIPT)]
                if scenario is not None:
                    args.extend(["--scenario", scenario])
                process = subprocess.run(
                    args, cwd=ROOT, env=environment, capture_output=True, encoding="utf-8",
                    timeout=5, check=False,
                )
                self.assertEqual(process.returncode, exit_code, process.stderr)
                evidence = json.loads(process.stdout)
                self.assert_capture(evidence, state, diagnostic)
                self.assertEqual(evidence["observations"], capture(config)["observations"])
