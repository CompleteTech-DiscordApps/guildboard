"""Synthetic, read-only T5 §2 binary coexistence decision checks."""
import importlib.util
import io
import json
from pathlib import Path
import sys
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "t10_binary_coexistence", ROOT / "scripts/verification/t10_binary_coexistence.py"
)
assessment = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = assessment
spec.loader.exec_module(assessment)


def inventory(*, phase="verified", observations=None, fences=(), after_restart=False,
              observed_after_restart=True, repair_route=None, repair_verified=False,
              complete=True, fence_evidence_verified=True):
    return {
        "source_version": 1,
        "target_version": 2,
        "phase": phase,
        "binaries": {
            "old": {"readers": [1], "writers": [1]},
            "new": {"readers": [1, 2], "writers": [1, 2]},
            "reader": {"readers": [1], "writers": []},
            "current": {"readers": [2], "writers": [2]},
        },
        "observations": observations if observations is not None else [
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "current", "state": "serving"}
        ],
        "durable_fences": list(fences),
        "observations_complete": complete,
        "fence_evidence_verified": fence_evidence_verified,
        "after_restart": after_restart,
        "observed_after_restart": observed_after_restart,
        "fence_evidence_verified_after_restart": True,
        "repair_verified_after_restart": True,
        "repair_route": repair_route,
        "repair_verified": repair_verified,
    }


class CompatibilityAssessmentTests(unittest.TestCase):
    def test_compatible_control_allows_activation_and_contraction_with_repair(self):
        result = assessment.assess(inventory(
            phase="activated", repair_route="forward_repair", repair_verified=True
        ))
        self.assertTrue(result["activation_allowed"])
        self.assertTrue(result["contraction_allowed"])
        self.assertEqual(result["activation_blockers"], [])
        self.assertEqual(result["contraction_blockers"], [])

    def test_read_only_old_worker_does_not_write_but_blocks_activation_and_contraction(self):
        data = inventory(phase="expanded", observations=[
            {"process_id": "legacy-reader", "identity": "legacy-reader@boot-a", "binary_id": "reader", "state": "serving"},
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "new", "state": "serving"},
        ])
        result = assessment.assess(data)
        self.assertFalse(result["activation_allowed"])
        self.assertIn("legacy-reader", result["activation_blockers"])
        self.assertFalse(result["contraction_allowed"])
        self.assertIn("legacy-reader", result["contraction_blockers"])
        self.assertTrue(result["additive_compatible"])

    def test_mixed_deployment_can_continue_during_additive_expansion(self):
        data = inventory(phase="expanded", observations=[
            {"process_id": "old-1", "identity": "old-1@boot-a", "binary_id": "old", "state": "serving"},
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "new", "state": "serving"},
        ])
        result = assessment.assess(data)
        self.assertTrue(result["additive_compatible"])
        self.assertFalse(result["activation_allowed"])
        self.assertEqual(result["activation_blockers"], ["old-1"])
        self.assertFalse(result["contraction_allowed"])

    def test_reader_compatible_but_old_writer_blocks_activation(self):
        data = inventory(phase="verified", observations=[
            {"process_id": "old-writer", "identity": "old-writer@boot-a", "binary_id": "old", "state": "serving"},
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "current", "state": "serving"},
        ])
        data["binaries"]["old"] = {"readers": [1, 2], "writers": [1]}
        result = assessment.assess(data)
        self.assertFalse(result["activation_allowed"])
        self.assertEqual(result["activation_blockers"], ["old-writer"])

    def test_durable_fence_for_old_identity_does_not_fence_returning_new_identity(self):
        data = inventory(phase="activated", observations=[
            {"process_id": "old-1", "identity": "old-1@boot-b", "binary_id": "old", "state": "serving"},
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "current", "state": "serving"},
        ], fences=["old-1@boot-a"], repair_route="isolated_restore", repair_verified=True)
        result = assessment.assess(data)
        self.assertFalse(result["activation_allowed"])
        self.assertIn("old-1", result["activation_blockers"])
        self.assertFalse(result["contraction_allowed"])
        self.assertIn("old-1", result["contraction_blockers"])
        self.assertTrue(any("identity" in reason for reason in result["contraction_reasons"]))

    def test_fenced_old_process_counts_only_when_exact_identity_is_durable(self):
        obs = [
            {"process_id": "old-1", "identity": "old-1@boot-a", "binary_id": "old", "state": "fenced"},
            {"process_id": "new-1", "identity": "new-1@boot-a", "binary_id": "current", "state": "serving"},
        ]
        data = inventory(phase="activated", observations=obs, fences=["old-1@boot-a"],
                         repair_route="forward_repair", repair_verified=True)
        self.assertTrue(assessment.assess(data)["contraction_allowed"])
        data["durable_fences"] = []
        result = assessment.assess(data)
        self.assertFalse(result["contraction_allowed"])
        self.assertIn("old-1", result["contraction_blockers"])

    def test_absent_or_incomplete_observations_fail_closed(self):
        for data in (inventory(observations=[]), inventory(complete=False), dict(inventory(), observations=None)):
            with self.subTest(data=data):
                result = assessment.assess(data)
                self.assertFalse(result["activation_allowed"])
                self.assertFalse(result["contraction_allowed"])
                self.assertIn("observations", " ".join(result["activation_reasons"]).lower())

    def test_restart_rechecks_process_and_fence_evidence(self):
        data = inventory(phase="activated", after_restart=True, observed_after_restart=False,
                         repair_route="forward_repair", repair_verified=True)
        result = assessment.assess(data)
        self.assertFalse(result["activation_allowed"])
        self.assertFalse(result["contraction_allowed"])
        self.assertTrue(any("restart" in reason for reason in result["activation_reasons"]))
        data["observed_after_restart"] = True
        data["fence_evidence_verified_after_restart"] = False
        result = assessment.assess(data)
        self.assertFalse(result["contraction_allowed"])
        self.assertTrue(any("fence" in reason for reason in result["contraction_reasons"]))
        data["fence_evidence_verified_after_restart"] = True
        data["repair_verified_after_restart"] = False
        result = assessment.assess(data)
        self.assertFalse(result["contraction_allowed"])
        self.assertTrue(any("repair" in reason for reason in result["contraction_reasons"]))

    def test_contraction_needs_verified_forward_repair_or_isolated_restore(self):
        for route, verified in ((None, False), ("forward_repair", False), ("arbitrary", True)):
            result = assessment.assess(inventory(phase="activated", repair_route=route,
                                                  repair_verified=verified))
            self.assertFalse(result["contraction_allowed"])
            self.assertTrue(any("repair" in reason or "restore" in reason
                                for reason in result["contraction_reasons"]))
        for route in ("forward_repair", "isolated_restore"):
            self.assertTrue(assessment.assess(inventory(
                phase="activated", repair_route=route, repair_verified=True
            ))["contraction_allowed"])

    def test_unknown_phase_and_malformed_process_are_blocked(self):
        result = assessment.assess(inventory(phase="mystery"))
        self.assertFalse(result["activation_allowed"])
        self.assertFalse(result["contraction_allowed"])
        bad = inventory()
        bad["observations"] = [{"process_id": "broken"}]
        result = assessment.assess(bad)
        self.assertFalse(result["activation_allowed"])
        self.assertFalse(result["contraction_allowed"])

    def test_assessment_is_read_only(self):
        data = inventory(phase="activated", repair_route="forward_repair", repair_verified=True)
        before = repr(data)
        assessment.assess(data)
        self.assertEqual(repr(data), before)

    def test_malformed_untrusted_shapes_fail_closed_without_exceptions(self):
        for change in (
            {"phase": []},
            {"repair_route": []},
            {"observations": [{"process_id": "x", "identity": "i", "binary_id": [], "state": "serving"}]},
            {"observations": [{"process_id": "x", "identity": "i", "binary_id": "current", "state": []}]},
        ):
            with self.subTest(change=change):
                result = assessment.assess(dict(inventory(), **change))
                self.assertFalse(result["activation_allowed"])
                self.assertFalse(result["contraction_allowed"])

    def test_cli_reads_json_from_stdin_and_emits_decision_only(self):
        valid = inventory(phase="activated", repair_route="forward_repair", repair_verified=True)
        stdin = io.BytesIO(json.dumps(valid).encode())
        stdout = io.StringIO()
        with mock.patch.object(assessment.sys, "stdin") as input_stream, \
                mock.patch.object(assessment.sys, "stdout", stdout):
            input_stream.buffer = stdin
            self.assertEqual(assessment.main(), 0)
        self.assertTrue(json.loads(stdout.getvalue())["contraction_allowed"])

        stdin = io.BytesIO(b"not json")
        stdout = io.StringIO()
        with mock.patch.object(assessment.sys, "stdin") as input_stream, \
                mock.patch.object(assessment.sys, "stdout", stdout):
            input_stream.buffer = stdin
            self.assertEqual(assessment.main(), 2)
        self.assertFalse(json.loads(stdout.getvalue())["activation_allowed"])


if __name__ == "__main__":
    unittest.main()
