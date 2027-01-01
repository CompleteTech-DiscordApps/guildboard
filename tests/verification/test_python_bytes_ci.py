"""Offline regression tests for the strict bytes warning lane."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/python_bytes_ci.py"
SUITES = (
    "test_t12_delivery_fixture.py",
    "test_t12_snapshot_pages.py",
    "test_t12_receipt_references.py",
    "test_t12_receipt_size.py",
)


class PythonBytesLaneTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.suites = self.root / "tests/verification"
        self.suites.mkdir(parents=True)

    def sample(self, statement, name="test_sample.py"):
        (self.suites / name).write_text(
            "import os, sys, unittest\n"
            "class Sample(unittest.TestCase):\n"
            "    def test_bytes(self):\n"
            + "".join(f"        {line}\n" for line in statement.splitlines()),
            encoding="utf-8",
        )

    def invoke(self, *suites):
        command = [sys.executable, "-I", "-B", str(LAUNCHER), "--root", str(self.root)]
        for name in suites:
            command.extend(["--suite", name])
        return subprocess.run(
            command, cwd=self.root, capture_output=True, text=True,
            encoding="utf-8", timeout=15,
        )

    def test_implicit_conversion_and_comparison_raise_bytes_warning(self):
        for statement in ("str(b'data')", "b'data' == 'data'"):
            with self.subTest(statement=statement):
                self.sample(statement)
                result = self.invoke("test_sample.py")
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn("test_sample.Sample.test_bytes", result.stderr)
                self.assertIn("BytesWarning:", result.stderr)

    def test_explicit_decode_passes_in_strict_mode(self):
        self.sample(
            "self.assertEqual(sys.flags.bytes_warning, 2)\n"
            "self.assertEqual(b'data'.decode('utf-8'), 'data')"
        )
        result = self.invoke("test_sample.py")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Ran 1 test", result.stderr)
        self.assertFalse((self.suites / "__pycache__").exists())

    def test_default_selection_runs_each_focused_suite(self):
        for name in SUITES:
            self.sample("self.assertEqual(sys.flags.bytes_warning, 2)", name)
        self.sample("self.fail('outside the lane')", "test_unrelated.py")
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in SUITES:
            self.assertIn(f"{Path(name).stem}.Sample.test_bytes", result.stderr)

    def test_missing_suite_is_an_error(self):
        result = self.invoke("test_missing.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("test_missing.py", result.stderr)

    def test_empty_suite_fails_even_after_a_passing_suite(self):
        self.sample("pass")
        (self.suites / "test_empty.py").write_text("import unittest\n", encoding="utf-8")
        result = self.invoke("test_sample.py", "test_empty.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Ran 1 test", result.stderr)
        self.assertIn("test_empty.py", result.stderr)
        self.assertIn("no tests", result.stderr)

    def test_skips_alone_do_not_count_as_execution(self):
        self.sample("self.skipTest('synthetic skip')")
        result = self.invoke("test_sample.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no tests", result.stderr)

    def test_failure_after_output_preserves_diagnostics(self):
        self.sample("print('test output')\nself.fail('synthetic failure')")
        result = self.invoke("test_sample.py")
        self.assertEqual(result.returncode, 1)
        self.assertIn("test output", result.stdout + result.stderr)
        self.assertIn("synthetic failure", result.stderr)

    def test_early_child_exit_cannot_report_success_or_hide_exit_code(self):
        for status in (0, 17):
            with self.subTest(status=status):
                self.sample(f"print('passed', flush=True)\nos._exit({status})")
                result = self.invoke("test_sample.py")
                self.assertEqual(result.returncode, status or 1, result.stderr)
                self.assertIn("test_sample.py", result.stderr)

    def test_selection_is_limited_to_individual_filenames(self):
        for name in ("", "../test_sample.py", "test_*.py"):
            with self.subTest(name=name):
                result = self.invoke(name)
                self.assertEqual(result.returncode, 2)
                self.assertIn("invalid suite", result.stderr)

    def test_workflow_runs_launcher_and_tests_with_read_only_pinned_actions(self):
        workflow = (ROOT / ".github/workflows/python-bytes-ci.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", workflow)
        self.assertIn("actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0", workflow)
        self.assertIn("timeout-minutes:", workflow)
        self.assertNotIn("pull_request_target", workflow)
        self.assertNotIn("secrets.", workflow)
        self.assertIn("-p test_python_bytes_ci.py", workflow)
        self.assertIn("run: python -I -B scripts/verification/python_bytes_ci.py", workflow)
        for name in SUITES:
            self.assertEqual(workflow.count(f"tests/verification/{name}"), 2)


if __name__ == "__main__":
    unittest.main()
