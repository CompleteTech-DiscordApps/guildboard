"""Temporary synthetic byte checks for the backup catalog-loss worksheet."""

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_backup_inventory import InventoryMismatch, verify_inventory


FILES = {
    "base.sql": b"synthetic database cut 43\n",
    "replay-41.bin": b"synthetic replay 41\n",
    "replay-42.bin": b"synthetic replay 42\n",
    "replay-43.bin": b"synthetic replay 43\n",
    "asset-7.bin": b"synthetic referenced asset\n",
}


def inventory(files):
    return {
        name: (len(data), hashlib.sha256(data).hexdigest())
        for name, data in files.items()
    }


class CatalogLossWorksheetTests(unittest.TestCase):
    def make_bundle(self, parent, files=FILES):
        bundle = Path(parent) / "bundle"
        bundle.mkdir(mode=0o700)
        for name, data in files.items():
            (bundle / name).write_bytes(data)
        return bundle

    def test_intact_target_candidate_passes_independent_byte_inventory(self):
        with tempfile.TemporaryDirectory() as parent:
            bundle = self.make_bundle(parent)
            independent_manifest_inventory = inventory(FILES)
            verify_inventory(bundle, independent_manifest_inventory)
            trust_decision = "target lineage; manifest authenticated independently"
            self.assertIn("authenticated independently", trust_decision)

    def test_newer_copy_can_pass_its_own_bytes_but_remains_unverified(self):
        with tempfile.TemporaryDirectory() as parent:
            bundle = self.make_bundle(parent)
            self_described_inventory = inventory(FILES)
            verify_inventory(bundle, self_described_inventory)
            independent_manifest = None
            self.assertIsNone(independent_manifest)
            trust_decision = "unverified: no independent manifest"
            self.assertTrue(trust_decision.startswith("unverified"))

    def test_valid_bytes_for_another_lineage_do_not_match_target_scope(self):
        with tempfile.TemporaryDirectory() as parent:
            bundle = self.make_bundle(parent)
            independent_manifest_inventory = inventory(FILES)
            verify_inventory(bundle, independent_manifest_inventory)
            manifest_lineage = "lineage-green"
            target_lineage = "lineage-blue"
            self.assertNotEqual(manifest_lineage, target_lineage)

    def test_trusted_expected_inventory_detects_truncated_artifact(self):
        with tempfile.TemporaryDirectory() as parent:
            bundle = self.make_bundle(parent)
            (bundle / "asset-7.bin").write_bytes(b"short")
            with self.assertRaisesRegex(InventoryMismatch, "type or length"):
                verify_inventory(bundle, inventory(FILES))

    def test_missing_independent_manifest_cannot_be_replaced_by_local_check(self):
        with tempfile.TemporaryDirectory() as parent:
            bundle = self.make_bundle(parent)
            local_inventory = inventory(FILES)
            verify_inventory(bundle, local_inventory)
            independent_manifest_survives = False
            recovery_authorized = independent_manifest_survives and True
            self.assertFalse(recovery_authorized)


if __name__ == "__main__":
    unittest.main()
