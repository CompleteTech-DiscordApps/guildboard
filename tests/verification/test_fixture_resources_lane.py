"""Exercise resource warning capture with only temporary Python suites."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/run_fixture_resources.py"


class FixtureResourcesLaneTests(unittest.TestCase):
    def run_suite(self, root, suite, *options, timeout=15):
        return subprocess.run(
            [
                sys.executable,
                str(LAUNCHER),
                "--root",
                str(root),
                "--suite",
                suite,
                *options,
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    def make_suite(self, root, name, source):
        suite = root / name
        suite.mkdir()
        (suite / "test_sample.py").write_text(source, encoding="utf-8")
        return name

    def test_cleanly_closed_resource_passes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "clean",
                "import tempfile, unittest\n"
                "class Check(unittest.TestCase):\n"
                "    def test_closed(self):\n"
                "        with tempfile.TemporaryFile() as resource:\n"
                "            resource.write(b'ok')\n",
            )
            result = self.run_suite(root, suite)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertRegex(result.stdout + result.stderr, r"(?i)1 test")

    def test_leaked_file_fails_without_warning_contents(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "leaky",
                "import unittest\n"
                "LEAK = open(__file__ + '.leak', 'w')\n"
                "LEAK.write('synthetic-sensitive-warning-text')\n"
                "class Check(unittest.TestCase):\n"
                "    def test_pass(self): self.assertTrue(True)\n",
            )
            result = self.run_suite(root, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)resourcewarning|resource warning")
        self.assertNotIn("synthetic-sensitive-warning-text", result.stdout + result.stderr)

    def test_warning_from_late_finalization_fails_even_when_test_passes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "late",
                "import unittest, warnings\n"
                "class Late:\n"
                "    def __init__(self): self.cycle = self\n"
                "    def __del__(self): warnings.warn('late-private-text', ResourceWarning)\n"
                "class Check(unittest.TestCase):\n"
                "    def test_pass(self):\n"
                "        resource = Late()\n"
                "        self.assertIs(resource.cycle, resource)\n",
            )
            result = self.run_suite(root, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)resourcewarning|resource warning")
        self.assertNotIn("late-private-text", result.stdout + result.stderr)

    def test_imported_helper_shutdown_warning_fails_without_contents(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "outside_helper.py").write_text(
                "LEAK = open(__file__ + '.private-path', 'w')\n"
                "LEAK.write('helper-private-text')\n",
                encoding="utf-8",
            )
            suite = self.make_suite(
                root,
                "suite",
                "import unittest, outside_helper\n"
                "class Check(unittest.TestCase):\n"
                "    def test_pass(self): self.assertTrue(True)\n",
            )
            result = self.run_suite(root, suite)
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ResourceWarning detected", output)
        self.assertNotIn("helper-private-text", output)
        self.assertNotIn("outside_helper.py.private-path", output)

    def test_ordinary_test_failure_is_reported(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "failure",
                "import unittest\n"
                "class Check(unittest.TestCase):\n"
                "    def test_bad(self): self.fail('synthetic test failure')\n",
            )
            result = self.run_suite(root, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic test failure", result.stdout + result.stderr)

    def test_missing_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = self.run_suite(Path(temporary), "missing")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)missing")

    def test_zero_case_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "empty").mkdir()
            result = self.run_suite(root, "empty")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(zero|no tests|empty)")

    def test_child_timeout_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "slow",
                "import time, unittest\n"
                "class Check(unittest.TestCase):\n"
                "    def test_slow(self): time.sleep(30)\n",
            )
            result = self.run_suite(root, suite, "--timeout", "0.2")
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(timeout|timed out)")


if __name__ == "__main__":
    unittest.main()
