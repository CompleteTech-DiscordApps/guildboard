"""Offline checks for the Python encoding portability lane."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts.verification import python_encoding_ci as lane


class PythonEncodingLaneTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / "tests/verification").mkdir(parents=True)

    def make_test(self, source):
        path = self.root / "tests/verification/test_sample.py"
        path.write_text(source, encoding="utf-8")
        return path

    def invoke(self, *args):
        return subprocess.run(
            [sys.executable, "-B", str(Path(__file__).resolve().parents[2] /
             "scripts/verification/python_encoding_ci.py"), "--root", str(self.root), *args],
            cwd=self.root, capture_output=True, text=True, encoding="utf-8", timeout=15,
        )

    def test_child_environment_disables_implicit_utf8_and_bytecode(self):
        env = lane.child_environment("C")
        self.assertEqual(env["LC_ALL"], "C")
        self.assertEqual(env["PYTHONCOERCECLOCALE"], "0")
        self.assertEqual(env["PYTHONUTF8"], "0")
        self.assertEqual(env["PYTHONWARNDEFAULTENCODING"], "1")
        self.assertEqual(env["PYTHONDONTWRITEBYTECODE"], "1")

    def test_locale_probe_rejects_an_ineffective_utf8_locale(self):
        fake = subprocess.CompletedProcess([], 0, json.dumps({"encoding": "UTF-8", "utf8_mode": 1}), "")
        with patch.object(lane.subprocess, "run", return_value=fake):
            with self.assertRaisesRegex(lane.LocaleNotEffective, "ineffective"):
                lane.probe_locale(self.root, "C")

    def test_non_ascii_input_implicit_read_fails_but_explicit_utf8_passes(self):
        self.make_test(
            "import unittest\n"
            "class Encoding(unittest.TestCase):\n"
            " def test_reads(self):\n"
            "  from pathlib import Path\n"
            "  p = Path(__file__).with_name('sample.md')\n"
            "  self.assertEqual(p.read_text(encoding='utf-8'), 'café\\n')\n"
            "  with self.assertRaises(EncodingWarning): p.read_text()\n"
        )
        (self.root / "tests/verification/sample.md").write_text("café\n", encoding="utf-8")
        result = self.invoke("--suite", "test_sample.py")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_suite_that_fails_after_output_propagates_failure(self):
        self.make_test(
            "import unittest\n"
            "class Failure(unittest.TestCase):\n"
            " def test_print_then_fail(self):\n"
            "  print('synthetic child output')\n"
            "  self.fail('synthetic failure')\n"
        )
        result = self.invoke("--suite", "test_sample.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic child output", result.stdout + result.stderr)
        self.assertIn("synthetic failure", result.stdout + result.stderr)

    def test_missing_suite_fails_closed(self):
        result = self.invoke("--suite", "test_missing.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("matched no files", result.stdout + result.stderr)

    def test_empty_suite_selection_fails_before_children(self):
        result = self.invoke("--suite", "")
        self.assertEqual(result.returncode, 2)
        self.assertIn("invalid suite pattern", result.stderr)

    def test_workflow_has_read_only_pinned_python_lane(self):
        workflow = (lane.Path(__file__).resolve().parents[2] /
                    ".github/workflows/python-encoding-ci.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("3d3c42e5aac5ba805825da76410c181273ba90b1", workflow)
        self.assertIn("6d4fd22b20465ccc0f7354476588e8df7c9ca0e0", workflow)
        self.assertIn("scripts/verification/python_encoding_ci.py", workflow)


if __name__ == "__main__":
    unittest.main()
