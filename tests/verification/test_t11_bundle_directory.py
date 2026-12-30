"""Exercise the final directory-version check on a private local bundle."""

import copy
import hashlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
import t11_backup_inventory as inventory


# Specified before creating the bundle, independently of its filesystem contents.
FILES = {
    "base.sql": b"synthetic base\n",
    "replay.bin": b"synthetic replay\n",
    "asset.bin": b"synthetic asset\n",
}
EXPECTED = {name: (len(data), hashlib.sha256(data).hexdigest())
            for name, data in FILES.items()}


@unittest.skipUnless(sys.platform.startswith("linux"), "requires Linux filesystem semantics")
class BundleDirectoryTests(unittest.TestCase):
    def setUp(self):
        self.parent = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.root = self.parent / "bundle"
        self.root.mkdir(mode=0o700)
        self.sibling = self.parent / "sibling"
        self.sibling.mkdir(mode=0o700)
        for name, data in FILES.items():
            (self.root / name).write_bytes(data)
        self.expected = copy.deepcopy(EXPECTED)

    def snapshot(self):
        # Read bytes and metadata other than access time, which reading can change.
        return {p.name: (p.read_bytes(), inventory._file_version(p.stat()))
                for p in self.root.iterdir()}

    def exercise(self, change, should_fail):
        real_listdir = os.listdir
        real_fstat = os.fstat
        real_verify = inventory._verify_member
        checked, listed, before, after, final, snapshots = [], [], [], [], [], []
        root_fd = []
        original_expected = copy.deepcopy(self.expected)
        original_files = self.snapshot()

        def list_then_change(fd):
            if not isinstance(fd, int):
                return real_listdir(fd)
            names = real_listdir(fd)
            listed.append(set(names))
            root_fd.append(fd)
            before.append(inventory._file_version(real_fstat(fd)))
            change(fd, before[-1])
            after.append(inventory._file_version(real_fstat(fd)))
            snapshots.append(self.snapshot())
            return names

        def observe_fstat(fd):
            result = real_fstat(fd)
            if root_fd and fd == root_fd[0]:
                final.append(inventory._file_version(result))
            return result

        def verify_member(fd, name, length, digest):
            real_verify(fd, name, length, digest)
            checked.append(name)

        with mock.patch.object(inventory.os, "listdir", side_effect=list_then_change), \
             mock.patch.object(inventory.os, "fstat", side_effect=observe_fstat), \
             mock.patch.object(inventory, "_verify_member", side_effect=verify_member):
            if should_fail:
                with self.assertRaisesRegex(
                    inventory.InventoryMismatch, "^bundle directory changed during verification$"
                ):
                    inventory.verify_inventory(self.root, self.expected)
            else:
                inventory.verify_inventory(self.root, self.expected)

        self.assertEqual(listed, [set(FILES)])
        self.assertCountEqual(checked, FILES)
        self.assertEqual(len(checked), len(FILES))
        self.assertEqual(len(final), 1)
        self.assertEqual(final[0], after[0])
        if should_fail:
            self.assertNotEqual(before[0], final[0])
        else:
            self.assertEqual(before[0], final[0])
        self.assertEqual(self.snapshot(), snapshots[0])
        self.assertEqual({name: snapshots[0][name] for name in FILES}, original_files)
        self.assertEqual(self.expected, original_expected)

    def test_unchanged_directory(self):
        self.exercise(lambda fd, version: None, False)

    def test_sibling_change_does_not_change_bundle(self):
        def change(fd, version):
            (self.sibling / "unlisted.bin").write_bytes(b"sibling")
        self.exercise(change, False)
        self.assertEqual((self.sibling / "unlisted.bin").read_bytes(), b"sibling")

    def test_new_unlisted_member_after_listing(self):
        def change(fd, version):
            (self.root / "unlisted.bin").write_bytes(b"unexpected")
            # Force a distinct real mtime even on filesystems with coarse clocks.
            os.utime(fd, ns=(version[-2] + 2_000_000_000,
                             version[-2] + 2_000_000_000))
        self.exercise(change, True)
        self.assertEqual((self.root / "unlisted.bin").read_bytes(), b"unexpected")
        (self.root / "unlisted.bin").unlink()
        self.exercise(lambda fd, version: None, False)

    def test_permission_change_after_validation(self):
        def change(fd, version):
            os.fchmod(fd, 0o500)
        self.exercise(change, True)
        self.assertEqual(self.root.stat().st_mode & 0o777, 0o500)
        self.root.chmod(0o700)
        self.exercise(lambda fd, version: None, False)


if __name__ == "__main__":
    unittest.main()
