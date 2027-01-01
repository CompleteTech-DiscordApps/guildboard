"""Synthetic decoded-record checks for the offline export inventory verifier."""

import copy
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification.t5_export_inventory import InvalidRecord, compare_export


def board(board_id="board-a", revision=7, identity="canonical-a", references=None):
    return {
        "board_id": board_id,
        "revision": revision,
        "identity": identity,
        "references": list(references or []),
    }


def ref(scope="shared-scope", asset="asset-a", version=3):
    return {"scope_id": scope, "asset_id": asset, "version": version}


def export(boards=None, cut=10):
    return {"cut": cut, "boards": list(boards or [])}


def inventory(boards=None, assets=None, cut=10, complete=True):
    return {
        "cut": cut,
        "complete": complete,
        "boards": list(boards or []),
        "assets": list(assets or []),
    }


class ExportInventoryTests(unittest.TestCase):
    def test_valid_asset_free_export_agrees(self):
        result = compare_export(export([board(references=[])]),
                                inventory([board(references=[])], []))
        self.assertTrue(result["agrees"])
        self.assertEqual(sum(result["counts"].values()), 0)

    def test_two_boards_can_share_one_scoped_selector_and_repeated_uses_count(self):
        shared = ref()
        boards = [board("board-a", 7, "canonical-a", [shared]),
                  board("board-b", 4, "canonical-b", [shared, shared])]
        result = compare_export(export(boards),
                                inventory(boards, [ref()]))
        self.assertTrue(result["agrees"])
        self.assertEqual(result["counts"]["unreferenced_extras"], 0)

    def test_extra_board_counts_every_use_of_a_shared_asset(self):
        shared = ref()
        matched = board(references=[shared])
        extra = board("board-b", 4, "canonical-b", [shared] * 3)
        result = compare_export(export([matched, extra]), inventory([matched], [shared]))

        self.assertFalse(result["agrees"])
        self.assertEqual(result["counts"]["extra_boards"], 1)
        self.assertEqual(result["counts"]["unreferenced_extras"], 3)

    def test_extra_boards_keep_asset_checks_and_cannot_offset_omissions(self):
        shared = ref()
        omitted = board(references=[shared, shared])
        moved = board("board-b", 4, "canonical-b", [shared, shared])
        invalid = board("board-c", 1, "canonical-c", [
            ref(version=2), ref(scope="other"), ref(asset="missing")])
        result = compare_export(export([moved, invalid]), inventory([omitted], [shared]))

        counts = result["counts"]
        self.assertEqual(counts["extra_boards"], 2)
        self.assertEqual(counts["omitted_boards"], 1)
        self.assertEqual(counts["omitted_references"], 2)
        self.assertEqual(counts["stale_versions"], 1)
        self.assertEqual(counts["wrong_scope_substitutions"], 1)
        self.assertEqual(counts["incomplete_assets"], 1)
        self.assertEqual(counts["unreferenced_extras"], 5)

    def test_incomplete_asset_inventory_never_claims_agreement(self):
        rows = [board(references=[ref()])]
        result = compare_export(export(rows), inventory(rows, [ref()], complete=False))
        self.assertFalse(result["agrees"])
        self.assertFalse(result["inventory_complete"])

    def test_mid_export_board_revision_change_is_reported(self):
        expected = board(revision=8)
        observed = board(revision=7)
        result = compare_export(export([observed]), inventory([expected]))
        self.assertFalse(result["agrees"])
        self.assertEqual(result["counts"]["changed_boards"], 1)

    def test_inconsistent_cuts_do_not_agree(self):
        row = board(references=[])
        result = compare_export(export([row], cut=11), inventory([row], cut=10))
        self.assertFalse(result["agrees"])
        self.assertFalse(result["same_cut"])

    def test_omissions_unreferenced_extras_wrong_scope_and_stale_versions_are_counted(self):
        expected = board(references=[ref("scope-a", "asset-a", 5),
                                     ref("scope-a", "asset-a", 5),
                                     ref("scope-b", "asset-b", 2)])
        observed = board(references=[ref("scope-a", "asset-a", 4),
                                     ref("scope-x", "asset-b", 2),
                                     ref("scope-z", "asset-extra", 1)])
        assets = [ref("scope-a", "asset-a", 5), ref("scope-b", "asset-b", 2),
                  ref("scope-c", "asset-unused", 1)]
        result = compare_export(export([observed]), inventory([expected], assets))
        counts = result["counts"]
        self.assertEqual(counts["omitted_references"], 3)
        self.assertEqual(counts["wrong_scope_substitutions"], 1)
        self.assertEqual(counts["stale_versions"], 1)
        self.assertEqual(counts["unreferenced_extras"], 5)
        self.assertEqual(counts["incomplete_assets"], 1)
        self.assertFalse(result["agrees"])

    def test_missing_asset_is_reported_without_showing_its_identity(self):
        marker = "private-selector-marker"
        row = board(references=[ref("scope-a", marker, 1)])
        result = compare_export(export([row]), inventory([row], []))
        self.assertEqual(result["counts"]["incomplete_assets"], 1)
        self.assertNotIn(marker, repr(result))

    def test_unresolved_references_do_not_rescan_inventory(self):
        # Count comparisons instead of relying on elapsed time.
        class AssetId(str):
            comparisons = 0
            __hash__ = str.__hash__

            def __eq__(self, other):
                AssetId.comparisons += 1
                return super().__eq__(other)

        size = 64
        assets = [ref("scope-a", AssetId(f"asset-{i}")) for i in range(size)]
        missing = [ref("scope-a", f"missing-{i}") for i in range(size)]
        wrong_scope = [ref("scope-b", f"asset-{i}") for i in range(size)]
        rows = [board(references=missing + wrong_scope + wrong_scope)]
        result = compare_export(export(rows), inventory(rows, assets))

        self.assertEqual(result["counts"]["incomplete_assets"], size)
        self.assertEqual(result["counts"]["wrong_scope_substitutions"], 2 * size)
        self.assertLessEqual(AssetId.comparisons, 4 * size)

    def test_unauthorized_additional_metadata_is_rejected_without_echoing_values(self):
        marker = "private-content-marker"
        observed = export([board(references=[])])
        observed["metadata"] = marker
        with self.assertRaises(InvalidRecord) as error:
            compare_export(observed, inventory([board(references=[])], []))
        self.assertNotIn(marker, str(error.exception))

    def test_duplicate_board_and_asset_records_are_rejected(self):
        row = board(references=[])
        with self.assertRaises(InvalidRecord):
            compare_export(export([row, copy.deepcopy(row)]), inventory([row], []))
        with self.assertRaises(InvalidRecord):
            compare_export(export([row]), inventory([row], [ref(), ref()]))


if __name__ == "__main__":
    unittest.main()
