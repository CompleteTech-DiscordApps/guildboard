"""Compose backup inventory and T5 asset-reference checks at one snapshot cut."""

import hashlib
from pathlib import Path
import runpy
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_backup_inventory import InventoryMismatch, verify_inventory

ASSET_PROBE = runpy.run_path(
    str(ROOT / "scripts/research/t5-asset-manifest-probe.py")
)["verify"]

BUNDLE_FILES = {
    "snapshot.sql": b"synthetic snapshot at revision 7\n",
    "replay-8.bin": b"synthetic replay position 8\n",
    "replay-9.bin": b"synthetic replay position 9\n",
}
ASSET_BYTES = {
    "asset-a": b"synthetic immutable board asset\n",
    "asset-b": b"second synthetic immutable board asset\n",
}
SNAPSHOT_REFERENCES = {
    asset_id: hashlib.sha256(contents).hexdigest()
    for asset_id, contents in ASSET_BYTES.items()
}
BUNDLE_EXPECTED = {
    name: (len(contents), hashlib.sha256(contents).hexdigest())
    for name, contents in BUNDLE_FILES.items()
}


def tree_bytes(root: Path) -> dict[str, bytes]:
    return {
        path.relative_to(root).as_posix(): path.read_bytes()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


class AssetClosureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="guildboard-t11-closure-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bundle = self.root / "bundle"
        self.extracted = self.root / "extracted-assets"
        self.bundle.mkdir(mode=0o700)
        self.extracted.mkdir(mode=0o700)
        for name, contents in BUNDLE_FILES.items():
            (self.bundle / name).write_bytes(contents)
        for asset_id, contents in ASSET_BYTES.items():
            (self.extracted / asset_id).write_bytes(contents)

    def assert_checks_do_not_change_files(self, bundle_before, assets_before):
        self.assertEqual(tree_bytes(self.bundle), bundle_before)
        self.assertEqual(tree_bytes(self.extracted), assets_before)

    def test_self_consistent_bundle_can_still_miss_a_referenced_asset(self):
        missing_id = "asset-missing"
        references = {**SNAPSHOT_REFERENCES,
                      missing_id: hashlib.sha256(b"referenced but absent").hexdigest()}
        (self.extracted / missing_id).unlink(missing_ok=True)
        bundle_before, assets_before = tree_bytes(self.bundle), tree_bytes(self.extracted)

        verify_inventory(self.bundle, BUNDLE_EXPECTED)
        with self.assertRaises(FileNotFoundError):
            ASSET_PROBE(self.extracted, references)

        self.assert_checks_do_not_change_files(bundle_before, assets_before)

    def test_outdated_digest_fails_asset_check_without_affecting_bundle_check(self):
        references = {**SNAPSHOT_REFERENCES, "asset-b": "0" * 64}
        bundle_before, assets_before = tree_bytes(self.bundle), tree_bytes(self.extracted)

        verify_inventory(self.bundle, BUNDLE_EXPECTED)
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            ASSET_PROBE(self.extracted, references)

        self.assert_checks_do_not_change_files(bundle_before, assets_before)

    def test_complete_asset_references_do_not_cover_a_missing_replay_file(self):
        (self.bundle / "replay-8.bin").unlink()
        bundle_before, assets_before = tree_bytes(self.bundle), tree_bytes(self.extracted)

        self.assertEqual(len(ASSET_PROBE(self.extracted, SNAPSHOT_REFERENCES)), 64)
        with self.assertRaisesRegex(InventoryMismatch, "inventory differs"):
            verify_inventory(self.bundle, BUNDLE_EXPECTED)

        self.assert_checks_do_not_change_files(bundle_before, assets_before)

    def test_complete_bundle_and_referenced_assets_pass_independently(self):
        bundle_before, assets_before = tree_bytes(self.bundle), tree_bytes(self.extracted)

        verify_inventory(self.bundle, BUNDLE_EXPECTED)
        self.assertEqual(len(ASSET_PROBE(self.extracted, SNAPSHOT_REFERENCES)), 64)

        self.assert_checks_do_not_change_files(bundle_before, assets_before)


if __name__ == "__main__":
    unittest.main()
