"""Self-tests for the scoped unittest returned-value discovery lane."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts/verification/python_test_return_ci.py"


class PythonTestReturnLaneTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "tests/verification").mkdir(parents=True)

    def add_suite(self, source, name="test_sample.py"):
        path = self.root / "tests/verification" / name
        path.write_text(source, encoding="utf-8")
        return path

    def invoke(self, *args):
        return subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "--root", str(self.root), *args],
            cwd=self.root, capture_output=True, text=True, encoding="utf-8", timeout=20,
        )

    def test_returns_none_skip_expected_failure_and_data_helper_are_preserved(self):
        self.add_suite(
            "import unittest\n"
            "class Samples(unittest.TestCase):\n"
            " def helper(self): return {'data': 3}\n"
            " def test_none(self): self.assertEqual(self.helper(), {'data': 3})\n"
            " @unittest.skip('synthetic skip')\n"
            " def test_skip(self): return False\n"
            " @unittest.expectedFailure\n"
            " def test_expected_failure(self): self.fail('expected')\n"
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 3 tests", result.stderr)
        self.assertIn("OK (skipped=1, expected failures=1)", result.stderr)

    def test_false_truthy_and_decorator_hidden_returns_fail_without_losing_counts(self):
        self.add_suite(
            "import unittest\n"
            "def hide_return(function):\n"
            " def wrapper(*args, **kwargs):\n"
            "  function(*args, **kwargs)\n"
            "  return None\n"
            " return wrapper\n"
            "class Samples(unittest.TestCase):\n"
            " def test_false(self): return False\n"
            " def test_truthy(self): return {'unexpected': True}\n"
            " @hide_return\n"
            " def test_hidden(self): return 'hidden'\n"
            " def test_normal_failure(self): self.fail('ordinary failure')\n"
            " def test_none(self): self.assertTrue(True)\n"
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("Ran 5 tests", result.stderr)
        self.assertIn("FAILED (failures=4)", result.stderr)
        for name in ("test_false", "test_truthy", "test_hidden"):
            self.assertIn(f"Samples.{name} returned a non-None value", result.stderr)
        self.assertIn("ordinary failure", result.stderr)

    def test_return_violation_inside_expected_failure_still_fails_the_lane(self):
        self.add_suite(
            "import unittest\n"
            "class Samples(unittest.TestCase):\n"
            " @unittest.expectedFailure\n"
            " def test_expected_return(self): return False\n"
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)
        self.assertIn("OK (expected failures=1)", result.stderr)

    def test_generator_and_coroutine_test_returns_fail_without_running_bodies(self):
        self.add_suite(
            "import unittest\n"
            "class Samples(unittest.TestCase):\n"
            " def test_generator(self):\n"
            "  self.fail('generator body must not run')\n"
            "  yield 1\n"
            " async def test_coroutine(self):\n"
            "  self.fail('coroutine body must not run')\n"
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("Ran 2 tests", result.stderr)
        self.assertIn("FAILED (failures=2)", result.stderr)
        self.assertIn("Samples.test_generator returned a non-None value", result.stderr)
        self.assertIn("Samples.test_coroutine returned a non-None value", result.stderr)

    def test_selected_suite_imports_repository_modules_under_isolated_python(self):
        self.add_suite(
            "import unittest\n"
            "import scripts.verification\n"
            "class Samples(unittest.TestCase):\n"
            " def test_ok(self): self.assertIsNotNone(scripts.verification)\n"
        )
        packages = self.root / "scripts/verification"
        packages.mkdir(parents=True)
        (self.root / "scripts/__init__.py").write_text("", encoding="utf-8")
        (packages / "__init__.py").write_text("", encoding="utf-8")
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(SCRIPT), "--root", str(self.root),
             "--suite", "test_sample.py"],
            cwd=self.root, capture_output=True, text=True, encoding="utf-8", timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)

    def test_invalid_or_empty_selection_fails_closed(self):
        self.add_suite("import unittest\nclass Samples(unittest.TestCase):\n def test_ok(self): pass\n")
        invalid = self.invoke("--suite", "../test_sample.py")
        self.assertEqual(invalid.returncode, 2)
        self.assertIn("invalid suite pattern", invalid.stderr)
        missing = self.invoke("--suite", "test_missing.py")
        self.assertEqual(missing.returncode, 2)
        self.assertIn("matched no tests", missing.stderr)

    def test_default_discovery_is_limited_to_verification_directory(self):
        self.add_suite("import unittest\nclass Samples(unittest.TestCase):\n def test_ok(self): pass\n")
        outside = self.root / "tests/integration"
        outside.mkdir(parents=True)
        (outside / "test_must_not_run.py").write_text(
            "raise RuntimeError('outside selected verification directory')\n", encoding="utf-8"
        )
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)

    def test_workflow_uses_read_only_permissions_pinned_helpers_and_path_filters(self):
        workflow = (REPO / ".github/workflows/python-test-return-ci.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", workflow)
        self.assertIn("actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0", workflow)
        self.assertIn("timeout-minutes: 10", workflow)
        for path in (
            ".github/workflows/python-test-return-ci.yml",
            "scripts/verification/python_test_return_ci.py",
            "tests/verification/test_python_test_return_ci.py",
        ):
            self.assertEqual(workflow.count(f"'{path}'"), 2)
        self.assertEqual(workflow.count("'tests/verification/**'"), 2)


if __name__ == "__main__":
    unittest.main()
