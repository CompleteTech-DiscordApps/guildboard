"""Exercise the snapshot fixture lane with a temporary, offline test tree."""

from fnmatch import fnmatchcase
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
RUNNER = "scripts/verification/run_snapshot_observers_ci.py"
WORKFLOW = ".github/workflows/snapshot-observers-ci.yml"
BASELINE = (
    "test_t12_snapshot_preflight.py",
    "test_t12_snapshot_interruptions.py",
    "test_t12_reducer_domain.py",
    "test_t12_snapshot_observations.py",
    "test_t5_tail_budget.py",
)
ADDITIONS = (
    "test_t12_snapshot_retry_reset.py",
    "test_t12_snapshot_preflight_extra.py",
    "test_t12_reducer_domain_edges.py",
    "test_t5_tail_budget_limits.py",
)
CASE = """import unittest
class Fixture(unittest.TestCase):
    def test_selected(self):
        {body}
"""


class SnapshotObserverLaneTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "temporary checkout"
        self.suites = self.root / "tests/verification"
        self.suites.mkdir(parents=True)

    def populate(self, names, body="print(__name__)"):
        for name in names:
            (self.suites / name).write_text(CASE.format(body=body), encoding="utf-8")

    def invoke(self):
        return subprocess.run(
            [sys.executable, "-I", "-B", str(ROOT / RUNNER), "--root", str(self.root)],
            cwd=self.root.parent, capture_output=True, text=True, encoding="utf-8", timeout=20,
        )

    def test_only_matching_modules_execute_once_in_filename_order(self):
        selected = BASELINE + ADDITIONS
        self.populate(reversed(selected))
        for name in (
            "test_t12_snapshot_engine.py",
            "test_t12_snapshot_observations_engine.py",
            "test_t5_tail_budget_mysql.py",
            "test_t12_load_tail_stability.py",
            "test_t12_reducer_domains.py",
            "test_snapshot_observers_ci.py",
        ):
            (self.suites / name).write_text(
                "raise AssertionError('unrelated test imported')\n", encoding="utf-8"
            )
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), [Path(name).stem for name in sorted(selected)])

    def test_each_missing_baseline_blocks_execution_even_with_matching_replacement(self):
        self.populate(BASELINE)
        for name in BASELINE:
            with self.subTest(name=name):
                original = self.suites / name
                renamed = original.rename(original.with_name(original.stem + "_renamed.py"))
                result = self.invoke()
                renamed.rename(original)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(name, result.stderr)
                self.assertEqual(result.stdout, "")

    def test_empty_selection_is_an_error(self):
        self.populate(["test_t12_snapshot_engine.py"])
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no snapshot", result.stderr.lower())
        self.assertEqual(result.stdout, "")

    def test_required_module_without_cases_fails(self):
        self.populate(BASELINE)
        (self.suites / BASELINE[0]).write_text("# no cases\n", encoding="utf-8")
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(BASELINE[0], result.stderr)

    def assert_stops_at_first_suite(self, source):
        self.populate(BASELINE)
        first = min(BASELINE)
        (self.suites / first).write_text(source, encoding="utf-8")
        result = self.invoke()
        self.assertNotEqual(result.returncode, 0, result.stderr)
        self.assertEqual(re.findall(r"^Running (.+)$", result.stderr, re.MULTILINE), [first])
        self.assertEqual(result.stdout, "")
        return result

    def test_skipped_module_setup_stops_the_lane(self):
        source = CASE.format(body="print(__name__)") + """
def setUpModule():
    raise unittest.SkipTest("fixture unavailable")
"""
        result = self.assert_stops_at_first_suite(source)
        self.assertIn("fixture unavailable", result.stderr)
        self.assertIn("Ran 0 tests", result.stderr)

    def test_only_skipped_cases_stop_the_lane(self):
        skip = "self.skipTest('fixture unavailable')"
        for body in (skip, f"with self.subTest():\n            {skip}"):
            with self.subTest(body=body):
                result = self.assert_stops_at_first_suite(CASE.format(body=body))
                self.assertIn("fixture unavailable", result.stderr)
                self.assertIn("Ran 1 test", result.stderr)

    def test_clean_exit_before_result_stops_the_lane(self):
        for source in ("raise SystemExit(0)", "raise SystemExit(None)", "import os\nos._exit(0)"):
            with self.subTest(source=source):
                result = self.assert_stops_at_first_suite(source)
                self.assertIn("without a test result", result.stderr)

    def test_passing_subtest_with_skipped_sibling_still_counts(self):
        self.populate(BASELINE)
        source = """import unittest
class Fixture(unittest.TestCase):
    def test_selected(self):
        with self.subTest("missing"):
            self.skipTest("fixture unavailable")
        with self.subTest("available"):
            print(__name__)
"""
        (self.suites / min(BASELINE)).write_text(source, encoding="utf-8")
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("fixture unavailable", result.stderr)
        self.assertEqual(result.stdout.splitlines(), [Path(name).stem for name in sorted(BASELINE)])

    def test_failing_addition_fails_the_lane(self):
        self.populate(BASELINE)
        self.populate(["test_t12_snapshot_retry_reset.py"], "self.fail('synthetic failure')")
        result = self.invoke()
        self.assertEqual(result.returncode, 1)
        self.assertIn("synthetic failure", result.stderr)

    def test_propagates_first_nonzero_status_and_stops(self):
        self.populate(BASELINE)
        (self.suites / "test_t12_snapshot_interruptions.py").write_text(
            "raise SystemExit(7)\n", encoding="utf-8"
        )
        result = self.invoke()
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertEqual(result.stdout.splitlines(), ["test_t12_reducer_domain"])


class SnapshotObserverWorkflowTests(unittest.TestCase):
    def test_workflow_is_pinned_read_only_and_bounded(self):
        workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")
        self.assertRegex(workflow, r"(?m)^permissions:\n  contents: read\n(?=\S)")
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("python-version: '3.12'", workflow)
        self.assertRegex(workflow, r"(?m)^    timeout-minutes: [1-9]$")
        actions = re.findall(r"uses: (\S+)", workflow)
        self.assertEqual(len(actions), 2)
        self.assertRegex(actions[0], r"^actions/checkout@[0-9a-f]{40}$")
        self.assertRegex(actions[1], r"^actions/setup-python@[0-9a-f]{40}$")
        self.assertLess(
            workflow.index("-p test_snapshot_observers_ci.py"),
            workflow.index(f"run: python -I -B {RUNNER}"),
        )

    def test_both_events_cover_helpers_suites_and_scenarios(self):
        workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")
        inputs = (
            WORKFLOW, RUNNER, "tests/verification/test_snapshot_observers_ci.py",
            "scripts/verification/t12_snapshot_observations.py",
            "scripts/verification/t12_snapshot_pages.py",
            "scripts/verification/t12_snapshot_partitions.py",
            "scripts/verification/t12_snapshot_retry_reset.py",
            "scripts/verification/t5_tail_budget.py",
            "docs/specifications/fixtures/GB-T5-S1-scenarios.json",
            "docs/specifications/fixtures/GB-T12-S1-scenarios.json",
            *(f"tests/verification/{name}" for name in BASELINE + ADDITIONS),
        )
        triggers = workflow.split("  workflow_dispatch:")[0]
        pull, push = triggers.split("  pull_request:\n")[1].split("  push:\n")
        self.assertIn("    branches: [main]", push)
        for event, section in (("pull_request", pull), ("push", push)):
            patterns = re.findall(r"^      - '([^']+)'$", section, re.MULTILINE)
            for path in inputs:
                with self.subTest(event=event, path=path):
                    self.assertTrue(any(fnmatchcase(path, pattern) for pattern in patterns), path)
            engine = "tests/verification/test_database_engines_ci.py"
            self.assertFalse(any(fnmatchcase(engine, pattern) for pattern in patterns))


if __name__ == "__main__":
    unittest.main()
