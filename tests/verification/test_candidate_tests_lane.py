"""Offline policy and discovery checks for the candidate release test lane."""

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/candidate-tests.yml"
LAUNCHER = ROOT / "scripts/verification/run_release_tests.py"
EXPECTED_PATHS = {
    "scripts/release/**",
    "tests/release/**",
    "scripts/verification/run_release_tests.py",
    "docs/releases/synthetic-candidate-notes.md",
    "tests/verification/test_candidate_tests_lane.py",
    ".github/workflows/candidate-tests.yml",
}
REQUIRED_MODULES = ("test_stage_candidate.py", "test_compare_versions.py")
PASSING_TEST = "import unittest\nclass T(unittest.TestCase):\n def test_ok(self): pass\n"


def event_paths(text, event):
    match = re.search(
        rf"(?ms)^  {re.escape(event)}:\n(?P<body>.*?)(?=^  [a-z_]+:|^permissions:)", text
    )
    if match is None:
        raise AssertionError(f"missing {event} filter")
    paths = re.search(r"(?ms)^    paths:\n(?P<paths>(?:      - .*\n)+)", match["body"])
    if paths is None:
        raise AssertionError(f"missing {event} paths")
    return set(re.findall(r"^      - ['\"]?([^'\"\n]+)['\"]?\s*$", paths["paths"], re.M))


class CandidateTestsWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_filters_cover_release_suite(self):
        self.assertEqual(event_paths(self.text, "pull_request"), EXPECTED_PATHS)
        self.assertEqual(event_paths(self.text, "push"), EXPECTED_PATHS)
        self.assertRegex(self.text, r"(?m)^    branches: \[main\]$")

    def test_workflow_is_read_only_pinned_and_bounded(self):
        self.assertRegex(self.text, r"(?m)^permissions:\n  contents: read$")
        self.assertIn("runs-on: ubuntu-latest", self.text)
        self.assertIn("persist-credentials: false", self.text)
        self.assertRegex(self.text, r"(?m)^    timeout-minutes: (?:[1-9]|[12][0-9]|30)$")
        refs = re.findall(r"(?m)^      - uses: (\S+)", self.text)
        self.assertEqual(len(refs), 2)
        for ref in refs:
            self.assertRegex(ref, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}")

    def invoke(self, root):
        return subprocess.run(
            [sys.executable, "-B", str(root / "scripts/verification/run_release_tests.py")], cwd=root,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True, text=True, timeout=20,
        )

    def fixture_root(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        (root / "scripts/verification").mkdir(parents=True)
        (root / "scripts/release").mkdir(parents=True)
        (root / "tests/release").mkdir(parents=True)
        (root / "scripts/__init__.py").write_text("", encoding="utf-8")
        (root / "scripts/release/__init__.py").write_text("", encoding="utf-8")
        shutil.copyfile(LAUNCHER, root / "scripts/verification/run_release_tests.py")
        for module in REQUIRED_MODULES:
            (root / "tests/release" / module).write_text(PASSING_TEST, encoding="utf-8")
        (root / "tests/release/test_staging_sync_faults.py").write_text(
            PASSING_TEST, encoding="utf-8"
        )
        (root / "tests/release/test_extra.py").write_text(PASSING_TEST, encoding="utf-8")
        return root

    def test_actual_launcher_runs_required_and_additional_matching_modules(self):
        root = self.fixture_root()
        result = self.invoke(root)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("test_stage_candidate.py: 1 test(s)", result.stdout)
        self.assertIn("test_compare_versions.py: 1 test(s)", result.stdout)
        self.assertIn("Discovered 4 release tests", result.stdout)
        self.assertIn("OK", result.stderr)

    def test_actual_launcher_fails_when_required_suite_is_missing(self):
        root = self.fixture_root()
        (root / "tests/release/test_compare_versions.py").unlink()
        result = self.invoke(root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("required suite test_compare_versions.py discovered no tests", result.stderr)

    def test_actual_launcher_fails_when_required_suite_is_empty(self):
        root = self.fixture_root()
        (root / "tests/release/test_compare_versions.py").write_text(
            "# required module with no tests\n", encoding="utf-8"
        )
        result = self.invoke(root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("required suite test_compare_versions.py discovered no tests", result.stderr)

    def test_actual_launcher_propagates_required_module_import_error(self):
        root = self.fixture_root()
        (root / "tests/release/test_compare_versions.py").write_text(
            "import deliberately_missing_release_fixture\n", encoding="utf-8"
        )
        result = self.invoke(root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Discovery failed for test_compare_versions.py", result.stderr)
        self.assertIn("deliberately_missing_release_fixture", result.stderr)

    def test_actual_launcher_propagates_additional_failing_module(self):
        root = self.fixture_root()
        (root / "tests/release/test_extra.py").write_text(
            "import unittest\nclass T(unittest.TestCase):\n def test_fail(self): self.fail('fixture failure')\n",
            encoding="utf-8",
        )
        result = self.invoke(root)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("fixture failure", result.stderr)

    def test_workflow_invokes_launcher_after_its_policy_tests(self):
        self.assertIn("python -m unittest discover -s tests/verification -p test_candidate_tests_lane.py -v", self.text)
        self.assertIn("python3 -B scripts/verification/run_release_tests.py", self.text)


if __name__ == "__main__":
    unittest.main()
