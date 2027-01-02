"""Exercise paired presence durability model evidence with synthetic fixtures."""

import json
import io
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from scripts.verification.t12_presence_durability import Board, compare, main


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

    def test_cli_fails_when_any_admission_control_or_projection_check_fails(self):
        passing_result = compare()
        failures = (
            ("freshAdmissionsMatchWithoutOldCursor", False),
            ("acceptedEditControlChangesBoth", False),
        )
        for field, value in failures:
            with self.subTest(field=field):
                failed_result = dict(passing_result)
                failed_result[field] = value
                with patch("scripts.verification.t12_presence_durability.compare", return_value=failed_result):
                    with redirect_stdout(io.StringIO()):
                        self.assertEqual(main([]), 1)

        for part in passing_result["durableProjectionPartsMatch"]:
            with self.subTest(projection_part=part):
                failed_result = dict(passing_result)
                failed_result["durableProjectionPartsMatch"] = dict(
                    passing_result["durableProjectionPartsMatch"]
                )
                failed_result["durableProjectionPartsMatch"][part] = False
                with patch("scripts.verification.t12_presence_durability.compare", return_value=failed_result):
                    with redirect_stdout(io.StringIO()):
                        self.assertEqual(main([]), 1)


if __name__ == "__main__":
    unittest.main()
