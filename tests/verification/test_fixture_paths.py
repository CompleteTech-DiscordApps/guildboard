"""Offline path and failure checks for the fixture path runner."""

import os
from pathlib import Path
import tempfile
import unittest

from scripts.verification import run_fixture_paths as runner


class FixturePathsTests(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory(prefix="checkout space ü ")
        self.addCleanup(self.work.cleanup)
        self.base = Path(self.work.name)
        self.checkout = self.base / "checkout with spaces ü"
        self.checkout.mkdir()
        self.suite = self.checkout / "tests" / "mini"
        self.suite.mkdir(parents=True)
        self.temp_parent = self.base / "owned temp parent space"
        self.temp_parent.mkdir()
        self.sentinel = self.temp_parent / "unrelated sentinel.txt"
        self.sentinel.write_text("keep this file\n", encoding="utf-8")

    def write_suite(self, source):
        (self.suite / "test_mini.py").write_text(source, encoding="utf-8")

    def run_mini_suite(self, timeout=5):
        return runner.run(
            self.checkout,
            self.temp_parent,
            os.sys.executable,
            suites=(("tests/mini", "test_mini.py"),),
            timeout_seconds=timeout,
        )

    def test_passes_from_independent_cwd_and_preserves_unrelated_file(self):
        self.write_suite(
            "import os, unittest\n"
            "class Mini(unittest.TestCase):\n"
            " def test_cwd(self): self.assertEqual(os.getcwd(), "
            + repr(str(self.checkout)) + ")\n"
        )
        previous = Path.cwd()
        try:
            os.chdir(self.base)
            self.assertEqual(self.run_mini_suite(), 0)
        finally:
            os.chdir(previous)
        self.assertEqual(self.sentinel.read_text(encoding="utf-8"), "keep this file\n")
        self.assertEqual(list(self.temp_parent.iterdir()), [self.sentinel])

    def test_failure_status_is_reported_and_owned_root_is_removed(self):
        self.write_suite(
            "import unittest\n"
            "class Mini(unittest.TestCase):\n"
            " def test_fail(self): self.fail('expected miniature failure')\n"
        )
        self.assertEqual(self.run_mini_suite(), 1)
        self.assertEqual(list(self.temp_parent.iterdir()), [self.sentinel])

    def test_hang_times_out_and_owned_root_is_removed(self):
        self.write_suite(
            "import time, unittest\n"
            "class Mini(unittest.TestCase):\n"
            " def test_hang(self): time.sleep(10)\n"
        )
        self.assertEqual(self.run_mini_suite(timeout=0.2), 124)
        self.assertEqual(list(self.temp_parent.iterdir()), [self.sentinel])

    def test_zero_test_discovery_is_rejected_and_owned_root_is_removed(self):
        (self.suite / "test_mini.py").write_text("VALUE = 1\n", encoding="utf-8")
        self.assertEqual(self.run_mini_suite(), 5)
        self.assertEqual(list(self.temp_parent.iterdir()), [self.sentinel])

    def test_nonstandard_child_status_is_propagated(self):
        child = self.base / "python fake"
        child.write_text("#!/bin/sh\nexit 7\n", encoding="utf-8")
        child.chmod(0o755)
        self.assertEqual(
            runner.run(
                self.checkout,
                self.temp_parent,
                python=child,
                suites=(("tests/mini", "test_mini.py"),),
            ),
            7,
        )
        self.assertEqual(list(self.temp_parent.iterdir()), [self.sentinel])

    def test_launcher_rejects_overlapping_checkout_and_temp_trees(self):
        nested = self.checkout / "nested"
        nested.mkdir()
        with self.assertRaisesRegex(runner.SuiteError, "separate directory trees"):
            runner.run(self.checkout, nested)


if __name__ == "__main__":
    unittest.main()
