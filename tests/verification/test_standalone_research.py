"""Failure and count checks for the standalone research test launcher."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/run_standalone_research.py"


class StandaloneResearchLauncherTests(unittest.TestCase):
    def run_suites(self, root, *suites, timeout=5):
        command = [sys.executable, str(LAUNCHER), "--root", str(root), "--timeout", str(timeout)]
        for suite in suites:
            command.extend(("--suite", suite))
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=20)

    def write_suite(self, root, name, source):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")
        return name

    def test_hyphenated_suite_passes_and_reports_count(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.write_suite(
                root,
                "tests/research/t2-test-policy-model.py",
                "import unittest\nclass Checks(unittest.TestCase):\n"
                "    def test_one(self): self.assertEqual(3, 3)\n"
                "    def test_two(self): self.assertTrue(True)\n",
            )
            result = self.run_suites(root, suite)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("PASS tests/research/t2-test-policy-model.py: 2 tests", result.stdout)

    def test_missing_suite_fails(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = self.run_suites(Path(temporary), "missing-test.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("suite file is missing", result.stdout + result.stderr)

    def test_empty_suite_fails(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.write_suite(root, "empty-test.py", "VALUE = 1\n")
            result = self.run_suites(root, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("0 tests discovered", result.stdout)

    def test_failed_suite_fails_and_later_suite_still_runs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            failing = self.write_suite(
                root,
                "failing-test.py",
                "import unittest\nclass Checks(unittest.TestCase):\n"
                "    def test_bad(self): self.fail('synthetic failure')\n",
            )
            passing = self.write_suite(
                root,
                "passing-test.py",
                "import unittest\nclass Checks(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            result = self.run_suites(root, failing, passing)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic failure", result.stdout + result.stderr)
        self.assertIn("PASS passing-test.py: 1 tests", result.stdout)

    def test_timed_out_suite_fails_and_later_suite_still_runs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            slow = self.write_suite(
                root,
                "slow-test.py",
                "import time, unittest\nclass Checks(unittest.TestCase):\n"
                "    def test_wait(self): time.sleep(2)\n",
            )
            passing = self.write_suite(
                root,
                "passing-test.py",
                "import unittest\nclass Checks(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            result = self.run_suites(root, slow, passing, timeout=0.2)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("timed out", result.stdout)
        self.assertIn("PASS passing-test.py: 1 tests", result.stdout)

    def test_suite_path_outside_root_fails(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "root"
            root.mkdir()
            outside = Path(temporary) / "outside-test.py"
            outside.write_text("VALUE = 1\n", encoding="utf-8")
            result = self.run_suites(root, "../outside-test.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("suite must be inside repository root", result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
