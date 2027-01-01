"""Exercise the offline T7 launcher and its workflow without a browser."""

from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ".github/workflows/accessibility-fixtures.yml"
LAUNCHER = "scripts/verification/run_accessibility_fixtures.py"
SELF_TEST = "tests/verification/test_accessibility_fixtures_ci.py"
SUITES = (
    "tests/research/test_t7_shell_semantics.py",
    "tests/research/test_t7_shell_contrast.py",
    "tests/research/test_t7_outline_structure.py",
    "tests/research/test_t7_outline_contrast.py",
    "tests/research/test_t7_text_spacing.py",
    "tests/verification/test_t7_input_equivalence.py",
    "tests/verification/test_t7_focus_coverage.py",
)
INPUTS = {
    "research-fixtures/t7-shell/index.html",
    "docs/research/t7-outline-prototype.html",
    "docs/verification/t7-text-spacing.md",
    "docs/verification/t12-regression-matrix.json",
    "docs/research/t7-browser-evidence.json",
    "tests/research/t7-browser-checks.js",
    "scripts/verification/t7_focus_coverage.py",
    "scripts/verification/t7_input_equivalence.py",
}

PASSING = """\
import sys
import unittest
from scripts.verification.synthetic import VALUE

class Sample(unittest.TestCase):
    def test_input(self):
        self.assertTrue(sys.flags.isolated)
        self.assertTrue(sys.dont_write_bytecode)
        self.assertEqual(VALUE, 7)
"""


class LauncherTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "fixture checkout"
        self.write("scripts/verification/synthetic.py", "VALUE = 7\n")
        for name in SUITES:
            self.write(name, PASSING)

    def write(self, name, source):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")

    def launch(self, *args):
        return subprocess.run(
            [sys.executable, "-I", "-B", str(ROOT / LAUNCHER), "--root", str(self.root), *args],
            cwd=self.root.parent, capture_output=True, text=True, timeout=15,
        )

    def test_only_the_seven_named_suites_run_once(self):
        for directory in ("research", "verification"):
            self.write(f"tests/{directory}/test_other.py", "raise RuntimeError('unselected')\n")
        # A package with the same import name must not replace the requested file.
        self.write("tests/research/test_t7_shell_contrast/__init__.py",
                   "raise RuntimeError('unselected package')\n")
        result = self.launch()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertCountEqual(result.stdout.splitlines(), [f"PASS {name} (1 test)" for name in SUITES])
        self.assertFalse(list(self.root.rglob("*.pyc")))

    def test_distinct_outcomes_and_continued_execution(self):
        (self.root / SUITES[0]).unlink()
        self.write(SUITES[1], "print('Ran 10 tests in 0.001s')\n")
        self.write(SUITES[2], PASSING.replace("self.assertEqual(VALUE, 7)", "self.skipTest('offline')"))
        self.write(SUITES[3], PASSING + "    def test_skip(self): self.skipTest('partial')\n")
        self.write(SUITES[4], PASSING + "    def test_fail(self): self.fail('fixture failed')\n")
        self.write(SUITES[5], "raise ImportError('broken checker')\n")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        statuses = ("MISSING", "EMPTY", "SKIPPED", "SKIPPED", "FAILED", "FAILED", "PASS")
        for status, name in zip(statuses, SUITES, strict=True):
            with self.subTest(name=name):
                self.assertIn(f"{status} {name}", result.stdout)
        self.assertIn("fixture failed", result.stderr)
        self.assertIn("broken checker", result.stderr)

    def test_each_nonpassing_outcome_alone_fails_the_lane(self):
        for status, source in (
            ("MISSING", None),
            ("EMPTY", ""),
            ("SKIPPED", "import unittest\nraise unittest.SkipTest('missing prerequisite')\n"),
            ("SKIPPED", PASSING + "    def test_skip(self): self.skipTest('partial')\n"),
            ("FAILED", PASSING + "    def test_fail(self): self.fail('regression')\n"),
        ):
            with self.subTest(status=status):
                if source is None:
                    (self.root / SUITES[-1]).unlink()
                else:
                    self.write(SUITES[-1], source)
                result = self.launch()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"{status} {SUITES[-1]}", result.stdout)
                self.assertEqual(result.stdout.count("PASS "), 6)

    def test_redirected_suite_is_not_executed(self):
        suite = self.root / SUITES[0]
        suite.unlink()
        suite.symlink_to(self.root / SUITES[1])
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f"FAILED {SUITES[0]} (redirected suite path)", result.stdout)

    def test_early_success_exit_has_no_test_result(self):
        self.write(SUITES[0], "print('Ran 1 test in 0.1s\\nOK')\nraise SystemExit(0)\n")
        result = self.launch()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f"FAILED {SUITES[0]}", result.stdout)

    def test_timeout_applies_to_import_and_later_suites_still_run(self):
        self.write(SUITES[0], "import time\ntime.sleep(30)\n")
        result = self.launch("--timeout", "1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(f"TIMEOUT {SUITES[0]}", result.stdout)
        self.assertIn(f"PASS {SUITES[-1]}", result.stdout)

    def test_invalid_timeouts_are_rejected_before_loading_any_suite(self):
        self.write(SUITES[0], "from pathlib import Path\nPath('started').touch()\n")
        for value in ("0", "-1", "nan", "inf", "1e999", "301"):
            with self.subTest(value=value):
                result = self.launch("--timeout", value)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn("--timeout", result.stderr)
                self.assertFalse((self.root / "started").exists())


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")

    def test_both_events_select_all_and_only_the_fixture_inputs(self):
        expected = {WORKFLOW, LAUNCHER, SELF_TEST, *SUITES, *INPUTS}
        events = self.workflow.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
        self.assertEqual(re.findall(r"^  (\w+):", events, re.M), ["pull_request", "push"])
        pr, push = events.split("  push:\n")
        self.assertTrue(pr.startswith("  pull_request:\n    paths:\n"))
        self.assertTrue(push.startswith("    branches: [main]\n    paths:\n"))
        for event in (pr, push):
            paths = event.split("    paths:\n", 1)[1].splitlines()
            self.assertCountEqual(paths, [f"      - '{path}'" for path in expected])

    def test_read_only_pinned_actions_and_focused_commands(self):
        self.assertIn("\npermissions:\n  contents: read\nconcurrency:", self.workflow)
        self.assertIn("persist-credentials: false", self.workflow)
        self.assertIn("python-version: '3.12'", self.workflow)
        self.assertRegex(self.workflow, r"\n    timeout-minutes: [1-9]\d*\n")
        self.assertNotRegex(self.workflow, r"pull_request_target|continue-on-error|secrets\.|: write")
        self.assertEqual(re.findall(r"uses: (\S+)", self.workflow), [
            "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
            "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0",
        ])
        self.assertEqual(re.findall(r"^        run: (.+)$", self.workflow, re.M), [
            "python -I -B -m unittest discover -s tests/verification "
            "-p test_accessibility_fixtures_ci.py -v",
            f"python -I -B {LAUNCHER}",
        ])


if __name__ == "__main__":
    unittest.main()
