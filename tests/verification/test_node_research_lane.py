"""Offline checks for the dependency-free Node research workflow."""

from pathlib import Path
import re
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/node-research.yml"
EXPECTED_PATHS = {
    "scripts/research/t8-interaction-experiment.mjs",
    "scripts/research/t7-local-browser-probe.cjs",
    "tests/research/t8-test-interaction-experiment.mjs",
    "tests/research/t8-identity-bounds.test.mjs",
    "tests/research/t7-local-probe.test.mjs",
    "tests/verification/test_node_research_lane.py",
    ".github/workflows/node-research.yml",
}
NODE_TESTS = [
    "tests/research/t8-test-interaction-experiment.mjs",
    "tests/research/t8-identity-bounds.test.mjs",
    "tests/research/t7-local-probe.test.mjs",
]


def event_paths(text, event):
    match = re.search(
        rf"(?ms)^  {re.escape(event)}:\n(?P<body>.*?)(?=^  [a-z_]+:|^permissions:)",
        text,
    )
    if match is None:
        raise AssertionError(f"missing {event} filter")
    paths = re.search(r"(?ms)^    paths:\n(?P<paths>(?:      - .*\n)+)", match["body"])
    if paths is None:
        raise AssertionError(f"missing {event} paths")
    return set(re.findall(r"^      - ['\"]?([^'\"\n]+)['\"]?\s*$", paths["paths"], re.M))


class NodeResearchWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_pull_request_and_main_push_filters_match(self):
        self.assertEqual(event_paths(self.text, "pull_request"), EXPECTED_PATHS)
        self.assertEqual(event_paths(self.text, "push"), EXPECTED_PATHS)
        self.assertRegex(self.text, r"(?m)^    branches: \[main\]$")

    def test_lane_uses_pinned_actions_read_only_checkout_and_finite_timeout(self):
        self.assertRegex(self.text, r"(?m)^permissions:\n  contents: read$")
        self.assertIn("runs-on: ubuntu-latest", self.text)
        self.assertIn("persist-credentials: false", self.text)
        self.assertRegex(self.text, r"(?m)^    timeout-minutes: (?:[1-9]|1[0-9]|20)$")
        refs = re.findall(r"(?m)^      - uses: (\S+)", self.text)
        self.assertEqual(len(refs), 3)
        for ref in refs:
            self.assertRegex(ref, r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+@[0-9a-f]{40}")
        self.assertRegex(self.text, r"(?m)^          node-version: 24$")

    def test_command_uses_exact_local_suite_paths_and_fixture_inputs_exist(self):
        matches = re.findall(r"(?m)^        run: node --test (.+)$", self.text)
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0].split(), NODE_TESTS)
        for relative in [*NODE_TESTS, *EXPECTED_PATHS]:
            with self.subTest(path=relative):
                self.assertTrue((ROOT / relative).is_file(), relative)

    def test_node_test_exit_status_propagates_success_and_failure(self):
        node = "node"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            passing = root / "passing.test.mjs"
            failing = root / "failing.test.mjs"
            passing.write_text("import test from 'node:test'; test('pass', () => {});\n", encoding="utf-8")
            failing.write_text("import test from 'node:test'; test('fail', () => { throw new Error('expected'); });\n", encoding="utf-8")
            ok = subprocess.run([node, "--test", str(passing)], cwd=ROOT, capture_output=True, text=True, timeout=10)
            bad = subprocess.run([node, "--test", str(failing)], cwd=ROOT, capture_output=True, text=True, timeout=10)
        self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
        self.assertNotEqual(bad.returncode, 0, bad.stdout + bad.stderr)


if __name__ == "__main__":
    unittest.main()
