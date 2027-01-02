"""Offline tests for the read-only candidate architecture-controls lane."""

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "scripts/verification/run_candidate_controls.py"
WORKFLOW = ROOT / ".github/workflows/candidate-controls.yml"


class CandidateControlsTests(unittest.TestCase):
    def setUp(self):
        parent = Path(os.environ["TMPDIR"]).resolve()
        self.temp = tempfile.TemporaryDirectory(dir=parent)
        self.root = Path(self.temp.name)
        self.candidate = self.root / "checkout"
        (self.candidate / "scripts/verification").mkdir(parents=True)
        (self.candidate / "tests/architecture-controls").mkdir(parents=True)
        shutil.copy2(LAUNCHER, self.candidate / "scripts/verification/run_candidate_controls.py")
        self.outside = self.root / "different-working-directory"
        self.outside.mkdir()
        self.scratch = self.root / "private-scratch"
        self.scratch.mkdir(mode=0o700)

    def tearDown(self):
        self.temp.cleanup()

    def write_test(self, source):
        (self.candidate / "tests/architecture-controls/test_synthetic.py").write_text(
            source, encoding="utf-8"
        )

    def run_candidate(self):
        return subprocess.run(
            [sys.executable, "-I", str(self.candidate / "scripts/verification/run_candidate_controls.py")],
            cwd=self.outside,
            env={**os.environ, "TMPDIR": str(self.scratch), "PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True,
            text=True,
            timeout=10,
        )

    def test_new_failing_case_is_discovered_and_fails_lane(self):
        self.write_test(
            "import unittest\nclass CandidateRegression(unittest.TestCase):\n"
            " def test_new_failure(self): self.fail('synthetic failure')\n"
        )
        result = self.run_candidate()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("Discovered 1 architecture-control tests", result.stdout)
        self.assertIn("synthetic failure", result.stdout + result.stderr)

    def test_import_error_fails_lane(self):
        self.write_test("this is not valid python !!!\n")
        result = self.run_candidate()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertRegex(result.stdout + result.stderr, r"(?i)(syntaxerror|importerror)")

    def test_no_cases_fails_lane(self):
        self.write_test("# no test cases\n")
        result = self.run_candidate()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("Discovered 0 architecture-control tests", result.stdout)

    def test_success_from_another_working_directory(self):
        self.write_test(
            "import unittest\nclass CandidateRegression(unittest.TestCase):\n"
            " def test_ok(self): self.assertTrue(True)\n"
        )
        result = self.run_candidate()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Discovered 1 architecture-control tests", result.stdout)
        self.assertEqual(result.stderr, "")

    def test_workflow_is_read_only_pinned_bounded_and_propagates_failure(self):
        text = WORKFLOW.read_text(encoding="utf-8")
        self.assertRegex(text, r"(?m)^  pull_request:$")
        self.assertRegex(text, r"(?m)^  push:\n    branches: \[main\]$")
        self.assertRegex(text, r"(?m)^permissions:\n  contents: read$")
        self.assertRegex(text, r"(?m)^    timeout-minutes: 10$")
        actions = re.findall(r"(?m)^      - uses: (\S+)", text)
        self.assertEqual(len(actions), 2)
        for action in actions:
            self.assertRegex(action, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}")
        self.assertIn("ref: ${{ github.event.pull_request.head.sha || github.sha }}", text)
        self.assertEqual(text.count("persist-credentials: false"), 1)
        self.assertIn("run: python -I scripts/verification/run_candidate_controls.py", text)
        self.assertNotRegex(text, r"(?m)^\s+continue-on-error:")
        self.assertNotIn("|| true", text)


if __name__ == "__main__":
    unittest.main()
