"""Exercise paired presence durability model evidence with synthetic fixtures."""

import json
import subprocess
import sys
import unittest
from pathlib import Path

from scripts.verification.t12_presence_durability import Board, compare


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "verification" / "t12_presence_durability.py"


class PresenceDurabilityTests(unittest.TestCase):
    def test_different_presence_traffic_keeps_all_durable_projections_equal(self):
        result = compare()
        self.assertEqual(result["evidenceClass"], "model")
        self.assertTrue(result["presenceTrafficVaries"])
        self.assertTrue(result["acceptedEditsIdentical"])
        self.assertTrue(result["canonicalProjectionsMatch"])
        self.assertTrue(all(result["durableProjectionPartsMatch"].values()))
        self.assertTrue(result["freshAdmissionsMatchWithoutOldCursor"])
        self.assertTrue(result["acceptedEditControlChangesBoth"])

    def test_projection_compares_each_durable_inventory_at_matching_cuts(self):
        board = Board()
        board.presence({"x": 3, "y": 7})
        board.accept_edit("operation-a", "element-a", "value-a")
        board.snapshot()
        projection = board.durable_projection()
        self.assertEqual(projection["revision"], 1)
        self.assertEqual([event["revision"] for event in projection["acceptedEvents"]], [1])
        self.assertEqual(projection["receipts"], ["operation-a"])
        self.assertEqual([item["revision"] for item in projection["snapshots"]], [1])
        self.assertEqual([item["revision"] for item in projection["outbox"]], [1])
        self.assertNotIn("cursor", json.dumps(projection))

    def test_presence_only_revision_and_snapshot_leak_faults_are_detected(self):
        result = compare()
        self.assertEqual(
            result["faultsDetected"],
            {"presenceRevisionIncrement": True, "snapshotCursorField": True},
        )

    def test_disconnect_and_fresh_admission_do_not_restore_old_cursor(self):
        board = Board()
        board.presence({"x": 10, "y": 20, "selection": ["element-a"]})
        board.accept_edit("operation-a", "element-a", "value-a")
        board.snapshot()
        board.disconnect()
        restored = board.admit_fresh()
        self.assertEqual(restored["elements"], {"element-a": "value-a"})
        self.assertIsNone(restored["cursor"])

    def test_real_accepted_edit_changes_both_paired_histories(self):
        result = compare()
        self.assertEqual(result["cuts"], ["after first accepted edit and snapshot", "after second accepted edit"])
        self.assertEqual(result["acceptedEditControlChangesBoth"], True)

    def test_cli_emits_model_evidence(self):
        process = subprocess.run(
            [sys.executable, "-B", str(SCRIPT)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        self.assertEqual(process.returncode, 0, process.stderr)
        evidence = json.loads(process.stdout)
        self.assertEqual(evidence["evidenceClass"], "model")
        self.assertTrue(evidence["canonicalProjectionsMatch"])
        self.assertEqual(len(evidence["limitations"]), 3)


if __name__ == "__main__":
    unittest.main()
