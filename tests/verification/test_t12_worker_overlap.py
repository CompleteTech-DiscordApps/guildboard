import errno
import os
import subprocess
import sys
import unittest
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.verification.t12_fixture_harness import HarnessConfig, fixture_run


@unittest.skipUnless(sys.platform == "linux", "Linux process fixture")
class WorkerOverlapTests(unittest.TestCase):
    def setUp(self):
        temporary_root = TemporaryDirectory()
        self.addCleanup(temporary_root.cleanup)
        self.root = Path(temporary_root.name)
        self.sentinel = self.root / "sentinel"
        self.sentinel.write_bytes(b"untouched sentinel\x00")
        self.config = HarnessConfig(root=self.root, seed=42)

    def guard_child(self, child):
        try:
            if child.poll() is None:
                child.kill()
            child.wait(timeout=5)
        finally:
            child.stdin.close()

    def assert_reaped(self, child):
        self.assertIsNotNone(child.returncode)
        with self.assertRaises(ChildProcessError):
            os.waitpid(child.pid, os.WNOHANG)

    def exercise_overlap(self, unexpected):
        popen = subprocess.Popen
        children = []

        def capture(*args, **kwargs):
            child = popen(*args, **kwargs)
            children.append(child)
            self.addCleanup(self.guard_child, child)
            return child

        with patch.object(subprocess, "Popen", side_effect=capture):
            with fixture_run(self.config) as outer:
                outer_pid = outer.start_worker()
                outer_child = children[-1]
                outer_stat = outer.namespace.stat()
                outer.clock.advance(17)
                outer_time = outer.clock.now()
                sentinel_bytes = self.sentinel.read_bytes()

                expectation = self.assertRaises(OSError) if unexpected else nullcontext()
                with expectation as failure:
                    with fixture_run(self.config) as inner:
                        inner_pid = inner.start_worker()
                        inner_child = children[-1]
                        inner_stat = inner.namespace.stat()
                        self.assertIsNot(outer_child, inner_child)
                        self.assertNotEqual(outer_pid, inner_pid)
                        self.assertNotEqual(outer.namespace, inner.namespace)
                        self.assertFalse(os.path.samestat(outer_stat, inner_stat))
                        self.assertEqual(outer.fixture, inner.fixture)
                        inner.clock.advance(41)
                        self.assertEqual(outer.clock.now(), outer_time)
                        self.assertIsNone(outer_child.poll())
                        self.assertIsNone(inner_child.poll())
                        if unexpected:
                            (inner.namespace / "unexpected").write_bytes(b"preserve me\x00")
                if unexpected:
                    self.assertEqual(failure.exception.errno, errno.ENOTEMPTY)

                self.assert_reaped(inner_child)
                self.assertIsNone(outer_child.poll())
                self.assertTrue(os.path.samestat(outer_stat, outer.namespace.stat()))
                self.assertEqual(outer.clock.now(), outer_time)
                self.assertEqual(self.sentinel.read_bytes(), sentinel_bytes)
                if unexpected:
                    self.assertTrue(os.path.samestat(inner_stat, inner.namespace.stat()))
                    self.assertEqual(set(inner.namespace.iterdir()), {inner.namespace / "unexpected"})
                    self.assertEqual((inner.namespace / "unexpected").read_bytes(), b"preserve me\x00")
                    self.assertEqual(set(self.root.iterdir()), {self.sentinel, outer.namespace, inner.namespace})
                else:
                    self.assertFalse(inner.namespace.exists())
                    self.assertEqual(set(self.root.iterdir()), {self.sentinel, outer.namespace})

        self.assert_reaped(outer_child)
        self.assertFalse(outer.namespace.exists())
        self.assertEqual(self.sentinel.read_bytes(), sentinel_bytes)
        if unexpected:
            self.assertEqual(set(self.root.iterdir()), {self.sentinel, inner.namespace})
            self.assertTrue(os.path.samestat(inner_stat, inner.namespace.stat()))
            self.assertEqual(set(inner.namespace.iterdir()), {inner.namespace / "unexpected"})
            self.assertEqual((inner.namespace / "unexpected").read_bytes(), b"preserve me\x00")
        else:
            self.assertEqual(set(self.root.iterdir()), {self.sentinel})

    def test_inner_exit_reaps_only_inner_worker(self):
        self.exercise_overlap(False)

    def test_inner_unexpected_file_preserves_namespace_after_reap(self):
        self.exercise_overlap(True)
