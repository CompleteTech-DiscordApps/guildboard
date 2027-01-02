"""Offline policy, discovery and execution checks for the candidate release test lane."""

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from textwrap import dedent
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
            [sys.executable, "-I", "-B", str(root / "scripts/verification/run_release_tests.py")], cwd=root,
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
        (root / "tests/release/test_extra.py").write_text(PASSING_TEST, encoding="utf-8")
        return root

    def run_fixture(self, source, *modules):
        root = self.fixture_root()
        for module in modules or ("test_extra.py",):
            (root / "tests/release" / module).write_text(
                "import unittest\n" + dedent(source), encoding="utf-8"
            )
        result = self.invoke(root)
        self.assertNotIn("PRIVATE_FIXTURE", result.stdout + result.stderr)
        return result

    def test_actual_launcher_runs_required_and_additional_matching_modules(self):
        root = self.fixture_root()
        result = self.invoke(root)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("test_stage_candidate.py: 1 test(s)", result.stdout)
        self.assertIn("test_compare_versions.py: 1 test(s)", result.stdout)
        self.assertIn("Discovered 3 release tests", result.stdout)
        self.assertIn("started=3 terminal=3 passed=3", result.stdout)
        self.assertIn("OK", result.stderr)

    def test_passing_subtests_count_once_and_required_body_runs_once(self):
        result = self.run_fixture("""
            from pathlib import Path
            class T(unittest.TestCase):
                def test_once(self):
                    Path("ran").touch(exist_ok=False)
                    for value in range(3):
                        with self.subTest(value=value):
                            self.assertLess(value, 3)
        """, REQUIRED_MODULES[0])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("started=3 terminal=3 passed=3", result.stdout)

    def test_duplicate_discovery_rejected_before_execution(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_once(self):
                    self.fail("must not execute")
            def load_tests(loader, tests, pattern):
                return unittest.TestSuite([tests, tests])
        """)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("duplicate", result.stderr)
        self.assertNotIn("must not execute", result.stderr)
        self.assertNotIn("Ran ", result.stderr)

    def test_required_id_cannot_disappear_from_combined_discovery(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_one(self): pass
                def test_two(self): pass
            def load_tests(loader, tests, pattern):
                name = "test_one" if pattern == "test*.py" else "test_two"
                return unittest.TestSuite([T(name)])
        """, REQUIRED_MODULES[1])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("missing required", result.stderr)

    def test_required_module_cannot_add_a_skip_only_in_combined_discovery(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_one(self): pass
                def test_two(self): self.skipTest("PRIVATE_FIXTURE")
            def load_tests(loader, tests, pattern):
                if pattern == "test*.py":
                    return tests
                return unittest.TestSuite([T("test_one")])
        """, REQUIRED_MODULES[0])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("required suite test_stage_candidate.py skipped", result.stderr)

    def test_duplicate_start_cannot_replace_another_id(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_one(self): pass
                def test_two(self): pass
                def run(self, result):
                    unittest.TestCase.run(T("test_one"), result)
        """)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("started=4 terminal=4", result.stdout)
        self.assertIn("missing starts=1", result.stderr)
        self.assertIn("duplicate starts=1", result.stderr)

    def test_missing_and_duplicate_terminal_callbacks_fail(self):
        for count in (0, 2):
            with self.subTest(count=count):
                result = self.run_fixture(f"""
                    class T(unittest.TestCase):
                        def test_one(self): pass
                        def run(self, result):
                            result.startTest(self)
                            for _ in range({count}):
                                result.addSuccess(self)
                            result.stopTest(self)
                """)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("terminal", result.stderr)
                self.assertNotIn("OK", result.stderr)

    def test_class_fixture_errors_and_skips_leave_unstarted_tests(self):
        for error in ("RuntimeError", "unittest.SkipTest"):
            with self.subTest(error=error):
                result = self.run_fixture(f"""
                    class T(unittest.TestCase):
                        @classmethod
                        def setUpClass(cls):
                            raise {error}("class unavailable")
                        def test_one(self): pass
                        def test_two(self): pass
                """)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("started=2 terminal=2", result.stdout)
                self.assertIn("missing starts=2", result.stderr)
                if error == "RuntimeError":
                    self.assertIn("ERROR: setUpClass", result.stderr)
                    self.assertIn("errors=1", result.stdout)
                else:
                    self.assertIn("skipped=1", result.stdout)

    def test_skipped_class_fails_either_required_suite_even_with_other_passes(self):
        for module in REQUIRED_MODULES:
            with self.subTest(module=module):
                result = self.run_fixture("""
                    @unittest.skip("PRIVATE_FIXTURE")
                    class T(unittest.TestCase):
                        def test_one(self): pass
                    class U(unittest.TestCase):
                        def test_two(self): pass
                """, module)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"required suite {module} skipped", result.stderr)
                self.assertNotIn("OK", result.stderr)

    def test_class_skip_after_execution_cannot_be_counted_as_a_test(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_one(self): pass
                @classmethod
                def tearDownClass(cls):
                    raise unittest.SkipTest("PRIVATE_FIXTURE")
        """, REQUIRED_MODULES[0])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("skip without a matching start", result.stderr)
        self.assertIn("started=3 terminal=3 passed=3", result.stdout)

    def test_all_skipped_lane_fails_explicitly(self):
        result = self.run_fixture("""
            @unittest.skip("PRIVATE_FIXTURE")
            class T(unittest.TestCase):
                def test_one(self): pass
        """, *REQUIRED_MODULES, "test_extra.py")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("all release tests skipped", result.stderr)
        self.assertIn("started=3 terminal=3 passed=0", result.stdout)

    def test_optional_skips_and_expected_failure_report_redacted_counts(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                @unittest.expectedFailure
                def test_expected(self): self.fail("PRIVATE_FIXTURE")
                def test_skip_a(self): self.skipTest("PRIVATE_FIXTURE")
                def test_skip_b(self): self.skipTest("PRIVATE_FIXTURE")
                def test_skip_c(self): self.skipTest("PRIVATE_FIXTURE_2")
        """)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("started=6 terminal=6 passed=2", result.stdout)
        self.assertIn("skipped=3", result.stdout)
        self.assertIn("skip_reason_counts=2,1", result.stdout)
        self.assertIn("expected_failures=1 unexpected_successes=0", result.stdout)

    def test_unexpected_success_fails_separately(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                @unittest.expectedFailure
                def test_unexpected(self): pass
        """)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("expected_failures=0 unexpected_successes=1", result.stdout)
        self.assertIn("UNEXPECTED SUCCESS", result.stderr)

    def test_failed_subtests_keep_failure_reporting_and_count_one_parent(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_subtests(self):
                    for value in ("PRIVATE_FIXTURE", "PRIVATE_FIXTURE_2"):
                        with self.subTest(value=value):
                            self.fail("subtest failed")
        """)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("subtest failed", result.stderr)
        self.assertIn("started=3 terminal=3 passed=2 failures=2", result.stdout)
        self.assertNotIn("missing terminal", result.stderr)

    def test_fixture_output_is_excluded_but_failure_is_visible(self):
        result = self.run_fixture("""
            import sys
            print("PRIVATE_FIXTURE")
            class T(unittest.TestCase):
                def test_failure(self):
                    print("PRIVATE_FIXTURE", file=sys.stderr)
                    self.fail("ordinary assertion")
        """)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ordinary assertion", result.stderr)
        self.assertIn("failures=1", result.stdout)

    def test_skipped_subtests_belong_to_required_parent(self):
        result = self.run_fixture("""
            class T(unittest.TestCase):
                def test_subtests(self):
                    for value in range(2):
                        with self.subTest(value=value):
                            self.skipTest("PRIVATE_FIXTURE")
        """, REQUIRED_MODULES[1])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("started=3 terminal=3 passed=2", result.stdout)
        self.assertIn("skipped=2", result.stdout)
        self.assertIn("required suite test_compare_versions.py skipped", result.stderr)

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
