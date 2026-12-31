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
        suite.mkdir(parents=True)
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

    def test_duplicate_suite_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "one",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            result = subprocess.run(
                [sys.executable, str(LAUNCHER), "--root", str(root),
                 "--suite", suite, "--suite", suite],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)duplicate suite")

    def test_inventory_rejects_unconfigured_fixture_suite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            configured = self.make_suite(
                root / "research-fixtures", "configured",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            self.make_suite(
                root / "research-fixtures", "omitted",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            result = subprocess.run(
                [sys.executable, str(LAUNCHER), "--root", str(root),
                 "--suite", f"research-fixtures/{configured}", "--check-inventory"],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(inventory|omitted)")

    def test_inventory_counts_tests_in_discoverable_packages(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = root / "research-fixtures" / "nested"
            package = suite / "checks"
            package.mkdir(parents=True)
            (package / "__init__.py").write_text("", encoding="utf-8")
            (package / "test_sample.py").write_text(
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
                encoding="utf-8",
            )
            result = subprocess.run(
                [sys.executable, str(LAUNCHER), "--root", str(root),
                 "--suite", "research-fixtures/nested", "--check-inventory"],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_duplicate_module_names_are_isolated_between_suites(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            first = self.make_suite(
                root, "first",
                "import unittest\nclass First(unittest.TestCase):\n"
                "    def test_first(self): print('first-suite')\n",
            )
            second = self.make_suite(
                root, "second",
                "import unittest\nclass Second(unittest.TestCase):\n"
                "    def test_second(self): print('second-suite')\n",
            )
            result = subprocess.run(
                [sys.executable, str(LAUNCHER), "--root", str(root),
                 "--suite", first, "--suite", second],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("first-suite", result.stdout + result.stderr)
        self.assertIn("second-suite", result.stdout + result.stderr)

    def test_failing_child_does_not_skip_later_passing_suite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            failing = self.make_suite(
                root, "failing",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_bad(self): self.fail('first-child-failed')\n",
            )
            passing = self.make_suite(
                root, "passing",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): print('later-child-passed')\n",
            )
            result = subprocess.run(
                [sys.executable, str(LAUNCHER), "--root", str(root),
                 "--suite", failing, "--suite", passing],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
        self.assertNotEqual(result.returncode, 0)
        output = result.stdout + result.stderr
        self.assertIn("first-child-failed", output)
        self.assertIn("later-child-passed", output)


if __name__ == "__main__":
    unittest.main()
