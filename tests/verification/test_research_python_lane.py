"""Focused launcher checks using only temporary synthetic Python suites."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/run_research_python.py"


class ResearchPythonLaneLauncherTests(unittest.TestCase):
    def run_suite(self, root, suite):
        return subprocess.run(
            [sys.executable, str(LAUNCHER), "--root", str(root), "--suite", suite],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
        )

    def make_suite(self, root, name, source):
        suite = root / name
        suite.mkdir()
        (suite / "test_sample.py").write_text(source, encoding="utf-8")
        return name

    def test_passing_suite_runs_and_reports_nonzero_test_count(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "passing",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): self.assertEqual(2 + 2, 4)\n",
            )
            result = self.run_suite(root, suite)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertRegex(result.stdout + result.stderr, r"(?i)1 test")

    def test_empty_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "empty").mkdir()
            result = self.run_suite(root, "empty")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(zero|no tests|empty)")

    def test_failing_suite_returns_failure(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "failing",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_bad(self): self.fail('synthetic failure')\n",
            )
            result = self.run_suite(root, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic failure", result.stdout + result.stderr)

    def test_missing_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = self.run_suite(Path(temporary), "missing")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(missing|not found|does not exist)")


if __name__ == "__main__":
    unittest.main()
