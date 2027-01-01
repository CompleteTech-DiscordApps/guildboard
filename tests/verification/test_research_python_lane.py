"""Focused launcher checks using only temporary synthetic Python suites."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, call, patch


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/run_research_python.py"


class ResearchPythonLaneLauncherTests(unittest.TestCase):
    def run_suites(self, root, *suites, timeout=None, check_inventory=False):
        command = [sys.executable, "-I", str(LAUNCHER), "--root", str(root)]
        for suite in suites:
            command.extend(("--suite", suite))
        if timeout is not None:
            command.append(f"--timeout={timeout}")
        if check_inventory:
            command.append("--check-inventory")
        return subprocess.run(
            command,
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
                "import sys, unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self):\n"
                "        self.assertEqual(2 + 2, 4)\n"
                "        self.assertTrue(sys.flags.isolated)\n",
            )
            result = self.run_suites(root, suite, timeout=2.5)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertRegex(result.stdout + result.stderr, r"(?i)1 test")
        self.assertNotIn("timed out", result.stderr)

    def test_empty_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "empty").mkdir()
            result = self.run_suites(root, "empty")
        self.assertEqual(result.returncode, 2)
        self.assertIn("no tests discovered", result.stderr)

    def test_failing_suite_returns_failure(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root,
                "failing",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_bad(self): self.fail('synthetic failure')\n",
            )
            result = self.run_suites(root, suite)
        self.assertEqual(result.returncode, 1)
        self.assertIn("synthetic failure", result.stdout + result.stderr)
        self.assertNotIn("timed out", result.stderr)

    def test_missing_suite_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            result = self.run_suites(Path(temporary), "missing")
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
            result = self.run_suites(root, suite, suite)
        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(result.stdout + result.stderr, r"(?i)duplicate suite")

    def test_inventory_rejects_unconfigured_fixture_suite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            configured = self.make_suite(
                root / "research-fixtures", "configured",
                "from pathlib import Path\nPath('launched').touch()\n"
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            self.make_suite(
                root / "research-fixtures", "omitted",
                "import unittest\nclass Check(unittest.TestCase):\n"
                "    def test_ok(self): pass\n",
            )
            result = self.run_suites(
                root, f"research-fixtures/{configured}", timeout=5, check_inventory=True,
            )
            self.assertFalse((root / "launched").exists())
        self.assertEqual(result.returncode, 2)
        self.assertIn("inventory mismatch", result.stderr)
        self.assertIn("omitted", result.stderr)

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
            result = self.run_suites(root, "research-fixtures/nested", check_inventory=True)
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
            result = self.run_suites(root, first, second)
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
            result = self.run_suites(root, failing, passing, timeout=5)
        self.assertEqual(result.returncode, 1)
        output = result.stdout + result.stderr
        self.assertIn("first-child-failed", output)
        self.assertIn("later-child-passed", output)
        self.assertNotIn("timed out", output)

    def test_invalid_timeout_rejected_before_launch(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            suite = self.make_suite(
                root, "unused", "from pathlib import Path\nPath('launched').touch()\n",
            )
            for value in ("0", "-0.5", "nan", "inf", "-inf", "1e999", "bad"):
                with self.subTest(timeout=value):
                    result = self.run_suites(root, suite, timeout=value)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn("--timeout", result.stderr)
                    self.assertIn("finite number greater than zero", result.stderr)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertEqual(result.stdout, "")
                    self.assertFalse((root / "launched").exists())

    def test_stalled_child_is_reaped_before_later_passing_suite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            stalled = self.make_suite(
                root, "stalled",
                "import os, time, unittest\nfrom pathlib import Path\n"
                "class Check(unittest.TestCase):\n"
                "    def test_wait(self):\n"
                "        Path('started').write_text(str(os.getpid()), encoding='ascii')\n"
                "        time.sleep(8)\n"
                "        Path('finished').touch()\n",
            )
            passing = self.make_suite(
                root, "passing",
                "import os, unittest\nfrom pathlib import Path\n"
                "class Check(unittest.TestCase):\n"
                "    def test_after(self):\n"
                "        pid = int(Path('started').read_text(encoding='ascii'))\n"
                "        if os.name == 'posix':\n"
                "            self.assertRaises(ProcessLookupError, os.kill, pid, 0)\n"
                "        print('later-child-passed')\n",
            )
            result = self.run_suites(root, stalled, passing, timeout=1)
            self.assertEqual(result.returncode, 124, result.stdout + result.stderr)
            self.assertTrue((root / "started").is_file())
            self.assertFalse((root / "finished").exists())
        self.assertIn("stalled timed out after 1s", result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertIn("later-child-passed", result.stdout)
        self.assertIn("OK", result.stderr)

    def test_bounded_reap_failure_and_later_failure_keep_timeout_status(self):
        main = runpy.run_path(str(LAUNCHER))["main"]
        stalled = Mock(returncode=None)
        stalled.wait.side_effect = subprocess.TimeoutExpired("stalled", 1)
        failing = Mock(returncode=1)
        failing.wait.return_value = 1
        errors = StringIO()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "stalled").mkdir()
            (root / "failing").mkdir()
            with (
                patch.object(subprocess, "Popen", side_effect=[stalled, failing]),
                redirect_stderr(errors),
                redirect_stdout(StringIO()),
            ):
                status = main(["--root", temporary, "--suite", "stalled", "--suite", "failing"])
        self.assertEqual(status, 124)
        self.assertEqual(stalled.method_calls, [
            call.wait(timeout=60), call.kill(), call.wait(timeout=2),
        ])
        failing.wait.assert_called_once_with(timeout=60)
        self.assertIn("could not reap stalled", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
