"""Synthetic logical inventory checks for T5 schema upgrades."""

import json
import subprocess
import sys
import unittest

from scripts.verification.t5_migration_preservation import compare_inventories


def board(guild="g1", board="b1", revision=7, **extra):
    return {"guild_id": guild, "board_id": board, "active_lineage_id": "l1",
            "active_revision": revision, **extra}


def receipt(guild="g1", board_id="b1", actor="u1", operation="op1", revision=7):
    return {"guild_id": guild, "board_id": board_id, "lineage_id": "l1",
            "actor_user_id": actor, "operation_id": operation, "revision": revision,
            "semantic_digest": "d1"}


class MigrationPreservationTest(unittest.TestCase):
    def test_row_order_and_additive_columns_do_not_change_logical_data(self):
        before = {
            "boards": [board(), board("g2", "b2", 2)],
            "receipts": [receipt(), receipt("g2", "b2", "u2", "op2", 2)],
            "assets": [{"guild_id": "g1", "board_id": "b1", "asset_id": "a1",
                        "object_ref": "o1", "canonical_digest": "h", "byte_length": 10}],
            "snapshot_assets": [{"guild_id": "g1", "board_id": "b1", "lineage_id": "l1",
                                  "snapshot_id": "s1", "asset_id": "a1"}],
        }
        after = {
            "boards": [board("g2", "b2", 2, added_column="ignored"),
                       board(added_column="ignored")],
            "receipts": list(reversed(before["receipts"])),
            "assets": [dict(before["assets"][0], width_px=5)],
            "snapshot_assets": list(before["snapshot_assets"]),
        }
        result = compare_inventories(before, after)
        self.assertTrue(result["preserved"])
        self.assertEqual(result["categories"], {})
        self.assertEqual(result["tables"]["boards"]["before_rows"], 2)

    def test_equal_row_count_with_swapped_tenant_scope_is_detected(self):
        before = {"boards": [board("g1", "b1"), board("g2", "b2", 2)]}
        after = {"boards": [board("g2", "b1"), board("g1", "b2", 2)]}
        result = compare_inventories(before, after)
        self.assertFalse(result["preserved"])
        self.assertEqual(result["categories"]["scope_mismatch"], 2)
        self.assertEqual(result["tables"]["boards"]["before_rows"],
                         result["tables"]["boards"]["after_rows"])
        self.assertNotIn("g1", str(result))

    def test_duplicate_receipt_identity_is_reported_without_row_contents(self):
        result = compare_inventories({"receipts": [receipt()]},
                                     {"receipts": [receipt(), receipt(revision=8)]})
        self.assertEqual(result["categories"]["duplicate_identity"], 1)
        self.assertNotIn("op1", str(result))

    def test_revision_values_are_compared_exactly(self):
        result = compare_inventories({"boards": [board(revision=9007199254740993)]},
                                     {"boards": [board(revision=9007199254740992)]})
        self.assertEqual(result["categories"]["changed_value"], 1)

    def test_omitted_inventory_differs_from_verified_empty_table(self):
        omitted = compare_inventories({}, {"boards": []})
        empty = compare_inventories({"boards": []}, {"boards": []})
        self.assertEqual(omitted["categories"]["omitted_inventory"], 1)
        self.assertTrue(empty["preserved"])

    def test_interrupted_upgrade_then_retry_and_additive_upgrade_preserve_heads(self):
        before = {"boards": [board(revision="9007199254740993")],
                  "receipts": [receipt(revision="9007199254740993")]}
        after_retry = {"boards": [board(revision="9007199254740993", recovery_generation=3)],
                       "receipts": [receipt(revision="9007199254740993")]}
        self.assertTrue(compare_inventories(before, after_retry)["preserved"])

    def test_asset_relationship_missing_is_bounded_and_reported(self):
        before = {"assets": [{"guild_id": "g1", "board_id": "b1", "asset_id": "a1",
                              "object_ref": "o1", "canonical_digest": "h", "byte_length": 1}],
                  "snapshot_assets": [{"guild_id": "g1", "board_id": "b1", "lineage_id": "l1",
                                        "snapshot_id": "s1", "asset_id": "a1"}]}
        after = {"assets": before["assets"], "snapshot_assets": []}
        result = compare_inventories(before, after)
        self.assertEqual(result["categories"]["missing_row"], 1)
        self.assertNotIn("o1", str(result))

    def test_stdin_json_cli_emits_count_only_report(self):
        payload = {"before": {"boards": [board()]}, "after": {"boards": []}}
        completed = subprocess.run(
            [sys.executable, "-I", "scripts/verification/t5_migration_preservation.py"],
            input=json.dumps(payload), text=True, capture_output=True, check=True,
        )
        report = json.loads(completed.stdout)
        self.assertEqual(report["categories"], {"missing_row": 1})
        self.assertNotIn("g1", completed.stdout)

    def test_cli_rejects_duplicate_json_keys(self):
        completed = subprocess.run(
            [sys.executable, "-I", "scripts/verification/t5_migration_preservation.py"],
            input='{"before":{},"before":{},"after":{}}', text=True, capture_output=True,
        )
        self.assertNotEqual(completed.returncode, 0)
        self.assertNotIn("g1", completed.stdout + completed.stderr)

    def test_rejects_ambiguous_or_unbounded_input(self):
        with self.assertRaises(ValueError):
            compare_inventories({"boards": [{"guild_id": "g", "board_id": "b",
                                               "active_lineage_id": "l", "active_revision": 1.0}]},
                                {"boards": []})
        with self.assertRaises(ValueError):
            compare_inventories({"unknown_table": []}, {"unknown_table": []})


if __name__ == "__main__":
    unittest.main()
