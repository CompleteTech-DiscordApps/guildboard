"""Local descriptor-level checks for synthetic inventory verification."""

from contextlib import contextmanager
import errno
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


BLOCK = 64 * 1024
CONTENTS = bytes(range(256)) * 600 + b"synthetic tail"
EXPECTED = {"asset.bin": (len(CONTENTS), hashlib.sha256(CONTENTS).hexdigest())}


class InventoryReadTests(unittest.TestCase):
    def setUp(self):
        self.parent = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.root = self.parent / "bundle"
        self.root.mkdir(mode=0o700)
        (self.root / "asset.bin").write_bytes(CONTENTS)

    @contextmanager
    def tracked_descriptors(self):
        real_open, real_close = os.open, os.close
        opened, closed = [], []

        def track_open(path, flags, *args, **kwargs):
            fd = real_open(path, flags, *args, **kwargs)
            opened.append((path, fd))
            return fd

        def track_close(fd):
            real_close(fd)
            closed.append(fd)

        try:
            with mock.patch.object(inventory.os, "open", side_effect=track_open), \
                 mock.patch.object(inventory.os, "close", side_effect=track_close):
                yield opened
        finally:
            self.assertEqual([path for path, _ in opened], [self.root, "asset.bin"])
            self.assertCountEqual(closed, [fd for _, fd in opened])
            for _, fd in opened:
                with self.assertRaises(OSError) as error:
                    os.fstat(fd)
                self.assertEqual(error.exception.errno, errno.EBADF)

    def assert_clean_verification(self):
        with self.tracked_descriptors():
            inventory.verify_inventory(self.root, EXPECTED)

    def test_short_reads_cover_multiple_blocks(self):
        real_read = os.read
        sizes = []

        def short_read(fd, count):
            data = real_read(fd, min(count, 8191))
            sizes.append((count, len(data)))
            return data

        with self.tracked_descriptors(), mock.patch.object(
            inventory.os, "read", side_effect=short_read
        ):
            inventory.verify_inventory(self.root, EXPECTED)
        self.assertGreater(len(CONTENTS), 2 * BLOCK)
        self.assertTrue(any(0 < actual < requested for requested, actual in sizes))
        self.assertEqual(sum(actual for _, actual in sizes), len(CONTENTS))
        self.assertEqual(sizes[-1], (1, 0))
        self.assert_clean_verification()

    def test_read_failures_close_descriptors_and_allow_clean_retry(self):
        for failure, message in (
            ("early_eof", "ended before"),
            ("extra_byte", "exceeded"),
            ("read_error", "artifact unavailable"),
        ):
            with self.subTest(failure=failure):
                real_read = os.read
                consumed = 0
                injected = []

                def failing_read(fd, count):
                    nonlocal consumed
                    if failure in ("early_eof", "read_error") and consumed >= BLOCK:
                        injected.append(True)
                        if failure == "early_eof":
                            return b""
                        raise OSError(errno.EIO, "synthetic read error")
                    if failure == "extra_byte" and consumed == len(CONTENTS):
                        self.assertEqual(count, 1)
                        injected.append(True)
                        return b"x"
                    data = real_read(fd, count)
                    consumed += len(data)
                    return data

                with self.tracked_descriptors(), mock.patch.object(
                    inventory.os, "read", side_effect=failing_read
                ):
                    with self.assertRaisesRegex(inventory.InventoryMismatch, message):
                        inventory.verify_inventory(self.root, EXPECTED)
                self.assertEqual(injected, [True])
                self.assertEqual(consumed, len(CONTENTS) if failure == "extra_byte" else BLOCK)
                self.assert_clean_verification()

    def test_equal_bytes_replaced_before_identity_check(self):
        replacement = self.parent / "replacement"
        replacement.write_bytes(CONTENTS)
        original_inode = (self.root / "asset.bin").stat().st_ino
        replacement_inode = replacement.stat().st_ino
        self.assertNotEqual(original_inode, replacement_inode)
        real_stat = os.stat
        replaced = []

        def replace_at_identity_check(path, *args, **kwargs):
            if path == "asset.bin" and kwargs.get("follow_symlinks") is False:
                os.replace(replacement, self.root / "asset.bin")
                replaced.append(True)
            return real_stat(path, *args, **kwargs)

        with self.tracked_descriptors(), mock.patch.object(
            inventory.os, "stat", side_effect=replace_at_identity_check
        ):
            with self.assertRaisesRegex(inventory.InventoryMismatch, "changed during"):
                inventory.verify_inventory(self.root, EXPECTED)
        self.assertEqual(replaced, [True])
        self.assertEqual((self.root / "asset.bin").stat().st_ino, replacement_inode)
        self.assertEqual((self.root / "asset.bin").read_bytes(), CONTENTS)
        self.assert_clean_verification()


if __name__ == "__main__":
    unittest.main()
