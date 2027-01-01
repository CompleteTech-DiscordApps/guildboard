"""Exercise the Node deprecation check with dependency-free, disposable suites."""

import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


REPO = Path(__file__).resolve().parents[2]
SCRIPT = "scripts/verification/node_deprecation_ci.py"
WORKFLOW = ".github/workflows/node-deprecation-ci.yml"
SUITES = (
    "tests/engineering/clock-schedule-equivalence.test.mjs",
    "tests/engineering/fixture-worker-channel.test.mjs",
    "tests/engineering/fixture-visual-viewport.test.mjs",
)
SOURCES = (
    "tests/support/clock.mjs",
    "tests/support/fixture-worker-channel.mjs",
    "tests/support/fixture-visual-viewport.mjs",
)


class NodeDeprecationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "tests/engineering").mkdir(parents=True)
        for suite in SUITES:
            self.write(suite, f'test("ran {Path(suite).stem}", () => {{}});')

    def write(self, suite, body):
        (self.root / suite).write_text(
            'import test from "node:test";\n' + body + "\n", encoding="utf-8"
        )

    def invoke(self, *args, **environment):
        return subprocess.run(
            [sys.executable, "-I", "-B", str(REPO / SCRIPT), "--root", str(self.root), *args],
            cwd=self.root, env={**os.environ, **environment}, capture_output=True,
            encoding="utf-8", timeout=12,
        )

    def test_runs_only_selected_suites_and_keeps_other_warnings_visible(self):
        self.write("tests/engineering/unselected.test.mjs", 'throw Error("unselected");')
        with (self.root / SUITES[0]).open("a", encoding="utf-8") as source:
            source.write('process.emitWarning("ordinary warning");\n')
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for suite in SUITES:
            self.assertIn(f"ran {Path(suite).stem}", result.stdout)
        self.assertIn("ordinary warning", result.stderr)

    def test_deprecation_from_test_child_fails_even_after_test_returns(self):
        self.write(
            SUITES[1],
            'test("deprecated", () => { process.emitWarning("old API", "DeprecationWarning"); });',
        )
        result = self.invoke(NODE_OPTIONS="--no-deprecation")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(SUITES[1], result.stderr)
        self.assertIn("DeprecationWarning: old API", result.stdout + result.stderr)

    def test_missing_suite_prevents_partial_execution(self):
        (self.root / SUITES[-1]).unlink()
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(SUITES[-1], result.stderr)
        self.assertNotIn("ran clock", result.stdout)

    def test_empty_skipped_and_todo_suites_fail_individually(self):
        for body in ("", 'test.skip("skipped", () => {});', 'test.todo("pending");'):
            with self.subTest(body=body):
                self.write(SUITES[1], body)
                result = self.invoke()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(SUITES[1], result.stderr)

    def test_console_output_cannot_substitute_for_test_execution(self):
        self.write(
            SUITES[1],
            'console.log("TAP version 13\\nok 1 - log\\n1..1\\n# tests 1\\n# suites 0\\n" + '
            '"# pass 1\\n# fail 0\\n# cancelled 0\\n# skipped 0\\n# todo 0");',
        )
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(SUITES[1], result.stderr)

    def test_assertion_failure_is_visible(self):
        self.write(
            SUITES[0],
            'import assert from "node:assert/strict";\n'
            'test("failure", () => assert.fail("synthetic failure"));',
        )
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("synthetic failure", result.stdout + result.stderr)
        self.assertIn(SUITES[0], result.stderr)

    def test_nonzero_child_exit_is_preserved(self):
        self.write(SUITES[0], "process.exit(17);")
        result = self.invoke()
        self.assertEqual(result.returncode, 17)
        self.assertIn(SUITES[0], result.stderr)

    def test_stalled_child_is_bounded(self):
        self.write(SUITES[0], 'test("stall", () => { setInterval(() => {}, 1000); });')
        result = self.invoke("--timeout", "1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(SUITES[0], result.stderr)
        self.assertIn("timed out", result.stderr)

    def test_missing_node_exits_with_diagnostic(self):
        result = self.invoke("--node", str(self.root / "absent"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Node", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_wrong_runtime_is_rejected_before_running_suites(self):
        result = self.invoke("--node", sys.executable)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Node 24", result.stderr)
        self.assertNotIn("Running", result.stdout)


class NodeDeprecationWorkflowTests(unittest.TestCase):
    def test_both_events_watch_all_suites_and_sources(self):
        workflow = (REPO / WORKFLOW).read_text(encoding="utf-8")
        expected = {
            WORKFLOW, SCRIPT, "tests/verification/test_node_deprecation_ci.py",
            *SUITES, *SOURCES,
        }
        for event in ("pull_request", "push"):
            with self.subTest(event=event):
                after_event = workflow.split(f"\n  {event}:\n", 1)[1]
                block = re.split(r"^\S|^  \S", after_event, maxsplit=1, flags=re.M)[0]
                paths = block.split("    paths:\n", 1)[1]
                self.assertEqual(set(re.findall(r"^      - '([^']+)'$", paths, re.M)), expected)

    def test_pinned_read_only_workflow_runs_tests_before_launcher(self):
        workflow = (REPO / WORKFLOW).read_text(encoding="utf-8")
        self.assertIn("permissions:\n  contents: read\n", workflow)
        self.assertNotIn(": write", workflow)
        self.assertNotIn("pull_request_target:", workflow)
        self.assertRegex(workflow, r"timeout-minutes: [1-9][0-9]*\n")
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("node-version: '24'", workflow)
        self.assertIn("python-version: '3.12'", workflow)
        self.assertEqual(re.findall(r"uses: (\S+)", workflow), [
            "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
            "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0",
            "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
        ])
        self.assertEqual(re.findall(r"^        run: (.*)$", workflow, re.M), [
            "python -I -B -m unittest discover -s tests/verification -p test_node_deprecation_ci.py -v",
            f"python -I -B {SCRIPT}",
        ])


if __name__ == "__main__":
    unittest.main()
