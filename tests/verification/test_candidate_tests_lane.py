"""Offline policy and zero-case checks for candidate staging CI."""

import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/candidate-tests.yml"
EXPECTED_PATHS = {
    "scripts/release/stage_candidate.py",
    "tests/release/test_stage_candidate.py",
    "tests/release/test_staging_sync_faults.py",
    "docs/releases/synthetic-candidate-notes.md",
    "tests/verification/test_candidate_tests_lane.py",
    ".github/workflows/candidate-tests.yml",
}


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


def discovery_python(text):
    match = re.search(r"(?ms)^        run: >-\n(?P<body>(?:          .*\n)+)", text)
    if match is None:
        raise AssertionError("missing folded staging discovery command")
    command = " ".join(line.strip() for line in match["body"].splitlines())
    args = shlex.split(command)
    if "-c" not in args:
        raise AssertionError("staging discovery must use the guarded Python command")
    return command, args[args.index("-c") + 1]


class CandidateTestsWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_filters_cover_the_lane(self):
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

    def test_actual_discovery_command_propagates_failures_and_rejects_zero_cases(self):
        command, code = discovery_python(self.text)
        self.assertIn("tests/release", command)
        self.assertIn("test_sta*.py", command)
        self.assertIn("countTestCases()", code)
        self.assertIn("result.wasSuccessful()", code)
        fixtures = (
            ("import unittest\nclass T(unittest.TestCase):\n def test_ok(self): pass\n", 0, 2),
            ("import unittest\nclass T(unittest.TestCase):\n def test_fail(self): self.fail('boom')\n", 1, 2),
            ("# intentionally discovers no tests\n", 1, 0),
        )
        for source, expected, count in fixtures:
            with self.subTest(expected=expected), tempfile.TemporaryDirectory() as tmp:
                suite_dir = Path(tmp) / "release"
                suite_dir.mkdir()
                (suite_dir / "test_stage_candidate.py").write_text(source, encoding="utf-8")
                (suite_dir / "test_staging_sync_faults.py").write_text(source, encoding="utf-8")
                synthetic_code = code.replace("tests/release", str(suite_dir))
                proc = subprocess.run(
                    [sys.executable, "-B", "-c", synthetic_code], cwd=tmp,
                    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                    capture_output=True, text=True, timeout=10,
                )
                self.assertEqual(proc.returncode, expected, proc.stdout + proc.stderr)
                self.assertIn(f"Discovered {count} synthetic staging tests", proc.stdout + proc.stderr)


if __name__ == "__main__":
    unittest.main()
