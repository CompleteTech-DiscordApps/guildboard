"""Offline coverage for the standalone Node shell model workflow."""

from pathlib import Path
import re
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/shell-models.yml"
EXPECTED_FILES = (
    "research-fixtures/t7-keyboard-focus/focus-between-invalid-fields.test.mjs",
    "research-fixtures/t7-save-status/consecutive-save-receipts.test.mjs",
    "research-fixtures/t7-moderation-feedback/revocation-during-disconnect.test.mjs",
    "research-fixtures/t7-accessibility-acceptance/live-region-write-trace.test.mjs",
)
EXPECTED_PATHS = {
    "research-fixtures/t7-shell/index.html",
    *EXPECTED_FILES,
    "tests/verification/test_shell_models_lane.py",
    ".github/workflows/shell-models.yml",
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


def invoked_files(text):
    run = re.search(r"(?ms)^      - name: Run shell model suites directly\n        run: \|\n(?P<body>(?:          .*\n)+)", text)
    if run is None:
        raise AssertionError("missing direct shell model command")
    commands = re.findall(r"^          node (\S+\.test\.mjs)$", run["body"], re.M)
    if len(commands) != len(run["body"].splitlines()):
        raise AssertionError("shell model run step must contain only direct Node test-file commands")
    return tuple(commands)


def require_suites(root):
    missing = [name for name in EXPECTED_FILES if not (root / name).is_file()]
    if missing:
        raise AssertionError("missing shell model suite(s): " + ", ".join(missing))
    return EXPECTED_FILES


class ShellModelsLaneTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_paths_cover_exact_lane(self):
        self.assertEqual(event_paths(self.text, "pull_request"), EXPECTED_PATHS)
        self.assertEqual(event_paths(self.text, "push"), EXPECTED_PATHS)
        self.assertRegex(self.text, r"(?m)^    branches: \[main\]$")

    def test_invoked_suites_match_the_four_named_fixtures(self):
        self.assertEqual(invoked_files(self.text), EXPECTED_FILES)
        self.assertEqual(require_suites(ROOT), EXPECTED_FILES)

    def test_missing_suite_is_reported(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name in EXPECTED_FILES[:-1]:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            with self.assertRaisesRegex(AssertionError, "missing shell model suite.*live-region-write-trace"):
                require_suites(root)

    def test_workflow_is_read_only_pinned_and_bounded(self):
        self.assertRegex(self.text, r"(?m)^permissions:\n  contents: read$")
        self.assertIn("persist-credentials: false", self.text)
        self.assertIn("node-version: '24'", self.text)
        self.assertRegex(self.text, r"(?m)^    timeout-minutes: [1-9]$")
        refs = re.findall(r"(?m)^      - uses: (\S+)", self.text)
        self.assertEqual(len(refs), 2)
        for ref in refs:
            self.assertRegex(ref, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}")


if __name__ == "__main__":
    unittest.main()
