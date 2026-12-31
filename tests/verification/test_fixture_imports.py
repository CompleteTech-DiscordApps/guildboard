"""Fresh-process import purity checks for the selected offline helpers."""

from pathlib import Path
import tempfile
import unittest

from scripts.verification.check_fixture_imports import DEFAULT_MODULES, check_imports


class FixtureImportTests(unittest.TestCase):
    def fixture(self, source):
        root = Path(tempfile.mkdtemp())
        package = root / "scripts" / "verification"
        package.mkdir(parents=True)
        (root / "scripts" / "__init__.py").write_text("")
        (package / "__init__.py").write_text("")
        (package / "fixture.py").write_text(source)
        self.addCleanup(__import__("shutil").rmtree, root)
        return root

    def run_fixture(self, root, timeout=2):
        return check_imports(("scripts.verification.fixture",), checkout=root, timeout=timeout)

    def test_selected_real_helpers_import_cleanly(self):
        result = check_imports(timeout=8)
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["modules"], list(DEFAULT_MODULES))

    def test_import_error_is_reported(self):
        result = self.run_fixture(self.fixture("raise ImportError('fixture failure')\n"))
        self.assertFalse(result["ok"])
        self.assertIn("import process failed", result["reason"])

    def test_premature_successful_exit_is_reported(self):
        result = self.run_fixture(self.fixture("raise SystemExit(0)\n"))
        self.assertFalse(result["ok"])
        self.assertIn("premature exit", result["reason"])

    def test_unsolicited_stdout_is_reported(self):
        result = self.run_fixture(self.fixture("print('unexpected')\n"))
        self.assertFalse(result["ok"])
        self.assertIn("unsolicited output", result["reason"])

    def test_unsolicited_stderr_is_reported(self):
        result = self.run_fixture(self.fixture("import sys; print('unexpected', file=sys.stderr)\n"))
        self.assertFalse(result["ok"])
        self.assertIn("unsolicited output", result["reason"])

    def test_working_directory_change_is_reported(self):
        result = self.run_fixture(self.fixture("import os; os.chdir('/')\n"))
        self.assertFalse(result["ok"])
        self.assertIn("import process failed", result["reason"])
        self.assertIn("working directory changed", result["stdout"])

    def test_temporary_directory_write_is_reported(self):
        result = self.run_fixture(self.fixture("open('side-effect', 'w').close()\n"))
        self.assertFalse(result["ok"])
        self.assertIn("temporary directory changed", result["stdout"])

    def test_timeout_is_bounded_and_reported(self):
        result = self.run_fixture(self.fixture("import time; time.sleep(2)\n"), timeout=0.1)
        self.assertFalse(result["ok"])
        self.assertEqual(result["reason"], "timeout")


if __name__ == "__main__":
    unittest.main()
