"""Synthetic failure and success checks for the isolated Python CI lane."""

from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts/verification/python_stdlib_ci.py"


class PythonStdlibLaneTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / "tests/verification").mkdir(parents=True)

    def add_suite(self, name, source):
        path = self.root / "tests/verification" / name
        path.write_text(source, encoding="utf-8")
        return path

    def invoke(self, *args, env=None):
        child_env = os.environ.copy()
        if env:
            child_env.update(env)
        return subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "--root", str(self.root), *args],
            cwd=self.root, env=child_env, capture_output=True, text=True,
            encoding="utf-8", timeout=20, check=False,
        )

    def test_ambient_pythonpath_cannot_supply_imports(self):
        leak = Path(self.temporary.name) / "ambient"
        leak.mkdir()
        (leak / "ambient_only.py").write_text("raise RuntimeError('ambient import used')\n", encoding="utf-8")
        self.add_suite(
            "test_sample.py",
            "import importlib.util, unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_isolated(self): self.assertIsNone(importlib.util.find_spec('ambient_only'))\n",
        )
        result = self.invoke("--suite", "test_sample.py", env={"PYTHONPATH": str(leak)})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)

    def test_empty_suite_fails_even_when_discovery_succeeds(self):
        self.add_suite("test_empty.py", "VALUE = 1\n")
        result = self.invoke("--suite", "test_empty.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_empty.py: discovery ran no tests", result.stderr)

    def test_all_skipped_suite_fails(self):
        self.add_suite(
            "test_skipped.py",
            "import unittest\n"
            "@unittest.skip('fixture')\n"
            "class Skipped(unittest.TestCase):\n"
            " def test_skipped(self): pass\n",
        )
        result = self.invoke("--suite", "test_skipped.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_skipped.py: discovery ran no executed tests", result.stderr)

    def test_partially_skipped_suite_succeeds(self):
        self.add_suite(
            "test_mixed.py",
            "import unittest\n"
            "class Mixed(unittest.TestCase):\n"
            " @unittest.skip('fixture')\n"
            " def test_skipped(self): pass\n"
            " def test_executed(self): pass\n",
        )
        result = self.invoke("--suite", "test_mixed.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_class_and_test_skips_do_not_count_as_executed(self):
        self.add_suite(
            "test_class_skip.py",
            "import unittest\n"
            "class ClassSkipped(unittest.TestCase):\n"
            " @classmethod\n"
            " def setUpClass(cls): raise unittest.SkipTest('fixture')\n"
            " def test_unused(self): pass\n"
            "class MethodSkipped(unittest.TestCase):\n"
            " @unittest.skip('fixture')\n"
            " def test_unused(self): pass\n",
        )
        result = self.invoke("--suite", "test_class_skip.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("discovery ran no executed tests", result.stderr)

    def test_class_skip_does_not_hide_passing_test(self):
        self.add_suite(
            "test_class_mixed.py",
            "import unittest\n"
            "class ClassSkipped(unittest.TestCase):\n"
            " @classmethod\n"
            " def setUpClass(cls): raise unittest.SkipTest('fixture')\n"
            " def test_unused(self): pass\n"
            "class Passing(unittest.TestCase):\n"
            " def test_pass(self): pass\n",
        )
        result = self.invoke("--suite", "test_class_mixed.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_all_skipped_subtests_fail(self):
        self.add_suite(
            "test_subtests.py",
            "import unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_subtests(self):\n"
            "  for i in range(2):\n"
            "   with self.subTest(i=i): self.skipTest('fixture')\n",
        )
        result = self.invoke("--suite", "test_subtests.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("discovery ran no executed tests", result.stderr)

    def test_passing_subtest_counts_despite_skipped_subtests(self):
        self.add_suite(
            "test_subtests_mixed.py",
            "import unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_subtests(self):\n"
            "  for i in range(3):\n"
            "   with self.subTest(i=i):\n"
            "    if i < 2: self.skipTest('fixture')\n"
            "    self.assertEqual(i, 2)\n",
        )
        result = self.invoke("--suite", "test_subtests_mixed.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_import_error_names_the_suite_and_propagates_failure(self):
        self.add_suite("test_broken.py", "import missing_lane_fixture\n")
        result = self.invoke("--suite", "test_broken.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_broken.py", result.stderr)
        self.assertIn("ModuleNotFoundError", result.stderr)

    def test_timeout_names_the_suite_and_returns_failure(self):
        self.add_suite(
            "test_slow.py",
            "import time, unittest\n"
            "class Slow(unittest.TestCase):\n"
            " def test_wait(self): time.sleep(2)\n",
        )
        result = self.invoke("--timeout", "0.1", "--suite", "test_slow.py")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("test_slow.py: timed out after 0.1 seconds", result.stderr)

    def test_ordinary_suite_runs_and_reports_its_test_count(self):
        self.add_suite(
            "test_sample.py",
            "import unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_success(self): self.assertEqual(2 + 2, 4)\n",
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)


if __name__ == "__main__":
    unittest.main()
