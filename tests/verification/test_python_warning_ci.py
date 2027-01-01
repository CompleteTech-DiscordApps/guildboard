"""Offline regression checks for the Python warning CI lane."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts/verification/python_warning_ci.py"


class PythonWarningLaneTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / "scripts/verification").mkdir(parents=True)
        (self.root / "tests/verification").mkdir(parents=True)
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        subprocess.run(["git", "-C", str(self.root), "config", "user.email", "test@example.invalid"], check=True)
        subprocess.run(["git", "-C", str(self.root), "config", "user.name", "Test"], check=True)

    def add_tracked(self, relative, source):
        path = self.root / relative
        path.write_text(source, encoding="utf-8")
        subprocess.run(["git", "-C", str(self.root), "add", relative], check=True)
        return path

    def invoke(self, *args):
        return subprocess.run(
            [sys.executable, "-B", str(SCRIPT), "--root", str(self.root), *args],
            cwd=self.root, capture_output=True, text=True, encoding="utf-8", timeout=20,
        )

    def test_invalid_escape_is_reported_with_relative_script_path(self):
        self.add_tracked("scripts/verification/bad_escape.py", 'value = "\\q"\n')
        result = self.invoke("--compile-only")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("scripts/verification/bad_escape.py", result.stderr)
        self.assertIn("SyntaxWarning", result.stderr)

    def test_runtime_deprecation_is_an_error_and_names_test(self):
        self.add_tracked("scripts/verification/clean.py", "VALUE = 1\n")
        self.add_tracked(
            "tests/verification/test_sample.py",
            "import unittest, warnings\n"
            "class Sample(unittest.TestCase):\n"
            " def test_deprecated(self):\n"
            "  warnings.warn('synthetic deprecated call', DeprecationWarning)\n",
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_sample.Sample.test_deprecated", result.stderr)
        self.assertIn("DeprecationWarning", result.stderr)

    def test_failing_test_is_reported(self):
        self.add_tracked("scripts/verification/clean.py", "VALUE = 1\n")
        self.add_tracked(
            "tests/verification/test_sample.py",
            "import unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_failure(self): self.fail('synthetic failure')\n",
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_sample.Sample.test_failure", result.stderr)
        self.assertIn("synthetic failure", result.stderr)

    def test_clean_compile_and_test_run(self):
        self.add_tracked("scripts/verification/clean.py", "VALUE = 1\n")
        self.add_tracked(
            "tests/verification/test_sample.py",
            "import unittest\n"
            "class Sample(unittest.TestCase):\n"
            " def test_clean(self): self.assertEqual(1, 1)\n",
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 1 test", result.stderr)

    def test_empty_script_discovery_fails(self):
        result = self.invoke("--compile-only")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no tracked verification scripts", result.stderr)

    def test_empty_test_discovery_fails(self):
        self.add_tracked("scripts/verification/clean.py", "VALUE = 1\n")
        result = self.invoke("--suite", "test_missing.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_missing.py", result.stderr)
        self.assertIn("matched no tests", result.stderr)

    def test_workflow_uses_read_only_pinned_python_conventions(self):
        workflow = (REPO / ".github/workflows/python-warning-ci.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("python-version: '3.12'", workflow)
        self.assertIn("scripts/verification/python_warning_ci.py", workflow)


if __name__ == "__main__":
    unittest.main()
